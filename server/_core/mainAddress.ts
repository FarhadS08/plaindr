import type { RequestHandler } from "express";

/**
 * Sends www visitors to the main address. A browser keeps the sign-in per
 * address, so with two of them readers would seem signed out on the other.
 */
export const redirectToMainAddress: RequestHandler = (req, res, next) => {
  if (req.hostname !== "www.plaindr.com") return next();
  res.redirect(301, `https://plaindr.com${req.originalUrl}`);
};
