import type { RequestHandler } from "express";

/** Headers that switch on protections the browser already has. */
export const setSecurityHeaders: RequestHandler = (_req, res, next) => {
  res.set({
    "Strict-Transport-Security": "max-age=31536000",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  next();
};
