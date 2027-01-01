import express, { type Express } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { handleRequestError } from "./errors";

// import.meta.dirname needs Node >= 20.11; derive it portably.
const here = path.dirname(fileURLToPath(import.meta.url));

function defaultDistPath(): string {
  return process.env.NODE_ENV === "development"
    ? path.resolve(here, "../..", "dist", "public")
    : path.resolve(here, "public");
}

/** Tell an address of a file or an API call from an address of a page. */
export function isMissingFile(url: string): boolean {
  const pathname = url.split("?")[0];
  // These end with the address of a policy, which can look like a file.
  if (pathname.startsWith("/dashboard/policies/")) return false;
  if (/^\/(api|assets)(\/|$)/.test(pathname)) return true;
  return /\.[^/]*$/.test(pathname);
}

/** Serve the built SPA (dist/public) with an index.html fallback. */
export function serveStatic(app: Express, distPath = defaultDistPath()) {
  if (!fs.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }

  // Vite puts a hash of the content in these names, so they never change.
  app.use(
    "/assets",
    express.static(path.join(distPath, "assets"), {
      immutable: true,
      maxAge: "1y",
    })
  );
  app.use(express.static(distPath));

  // The website's own pages all start from index.html.
  app.use("*", (req, res) => {
    if (isMissingFile(req.originalUrl)) {
      res.status(404).type("text").send("Not found");
      return;
    }
    res.sendFile(path.resolve(distPath, "index.html"));
  });

  // Express only passes errors on to handlers that were added later, so the
  // one in ./app.ts doesn't see what goes wrong here.
  app.use(handleRequestError);
}
