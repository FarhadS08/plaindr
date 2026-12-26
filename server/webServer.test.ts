/** What the web server sends besides the API: files, pages and headers. */
import fs from "node:fs";
import { createServer, get, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "./_core/app";
import { serveStatic } from "./_core/static";

let dist: string;
let server: Server;
let origin: string;

beforeAll(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  dist = fs.mkdtempSync(path.join(os.tmpdir(), "plaindr-dist-"));
  fs.mkdirSync(path.join(dist, "assets"));
  fs.writeFileSync(path.join(dist, "index.html"), "<title>Plaindr</title>");
  fs.writeFileSync(path.join(dist, "assets", "index-abc.js"), "1;");
  const app = createApp();
  serveStatic(app, dist);
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  fs.rmSync(dist, { recursive: true });
  vi.restoreAllMocks();
});

describe("pages and files", () => {
  it.each([
    "/",
    "/dashboard",
    "/invite/a-code",
    "/sign-in?next=/a.b",
    "/dashboard/policies/https%3A%2F%2Fexample.com%2Fterms.pdf",
  ])("answers %s with the website", async address => {
    const res = await fetch(origin + address);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>Plaindr</title>");
    expect(res.headers.get("cache-control")).toBe("public, max-age=0");
  });

  it.each(["/assets/index-old.js", "/robots.txt", "/api/nothing", "/.env"])(
    "answers %s with 404 when there is no such file",
    async address => {
      const res = await fetch(origin + address);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not found");
      expect(res.headers.get("cache-control") ?? "").not.toContain("immutable");
    },
  );

  it("lets browsers keep files whose name changes with their content", async () => {
    const res = await fetch(`${origin}/assets/index-abc.js`);
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
  });
});

describe("headers", () => {
  it.each(["/", "/assets/index-abc.js", "/assets/none.js", "/api/trpc/none"])(
    "protects the answer to %s",
    async address => {
      const { headers } = await fetch(origin + address);
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("x-frame-options")).toBe("DENY");
      expect(headers.get("strict-transport-security")).toContain("max-age=");
      expect(headers.has("x-powered-by")).toBe(false);
    },
  );
});

describe("the www address", () => {
  // fetch doesn't let a caller choose the Host header.
  const ask = (host: string) =>
    new Promise<[number?, string?]>((resolve, reject) => {
      get(`${origin}/invite/a-code?x=1`, { headers: { host } }, res => {
        res.resume();
        resolve([res.statusCode, res.headers.location]);
      }).on("error", reject);
    });

  it("leads to the same page of the main address", async () => {
    expect(await ask("www.plaindr.com")).toEqual([
      301,
      "https://plaindr.com/invite/a-code?x=1",
    ]);
  });

  it.each(["plaindr.com", "www.example.com", "localhost"])(
    "is the only one that does: %s answers itself",
    async host => {
      expect(await ask(host)).toEqual([200, undefined]);
    },
  );
});

describe("request bodies", () => {
  it.each(["application/json", "application/x-www-form-urlencoded"])(
    "refuses a compressed %s body",
    async type => {
      const res = await fetch(`${origin}/api/trpc/auth.me`, {
        method: "POST",
        headers: { "Content-Type": type, "Content-Encoding": "gzip" },
        body: new Uint8Array(gzipSync("{}")),
      });
      expect(res.status).toBe(415);
      // Our own answer: the body was refused before it reached the API.
      expect(await res.json()).toEqual({ error: "Bad request" });
    },
  );
});
