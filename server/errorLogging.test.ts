/**
 * What the website writes to its log. In December 2026 every Library request
 * failed for lack of BACKEND_URL without a single log line, while visitors
 * closing their browser showed up as errors with a full stack trace.
 */
import fs from "node:fs";
import { createServer, type Server } from "node:http";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./_core/app";
import { ENV, missingSettings } from "./_core/env";
import { serveStatic } from "./_core/static";
import { verifySupabaseSession } from "./_core/supabaseAuth";

vi.mock("./_core/supabaseAuth", () => ({ verifySupabaseSession: vi.fn() }));

let dist: string;
let server: Server;
let port: number;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  dist = fs.mkdtempSync(path.join(os.tmpdir(), "plaindr-dist-"));
  fs.writeFileSync(path.join(dist, "index.html"), "<title>Plaindr</title>");
  const app = createApp();
  app.set("env", "production"); // Express prints nothing in test mode
  app.get("/half", (_req, res, next) => {
    res.write("half an answer");
    next(new Error("the rest is missing"));
  });
  serveStatic(app, dist);
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(dist, { recursive: true });
  vi.restoreAllMocks();
});

const logged = (level: "error" | "warn") =>
  vi.mocked(console[level]).mock.calls.map(args => args.join(" "));

function listLibrary() {
  const input = encodeURIComponent(
    JSON.stringify({ json: { organization_id: null } }),
  );
  return fetch(
    `http://127.0.0.1:${port}/api/trpc/userPolicies.list?input=${input}`,
  );
}

describe("tRPC errors", () => {
  it("logs a failure on our side with the procedure, code and reason", async () => {
    vi.mocked(verifySupabaseSession).mockResolvedValue({
      id: "user-1",
      accessToken: "secret-token",
    } as Awaited<ReturnType<typeof verifySupabaseSession>>);
    vi.spyOn(ENV, "backendUrl", "get").mockReturnValue("");

    expect((await listLibrary()).status).toBe(500);

    expect(logged("error")).toEqual([
      "[trpc] userPolicies.list INTERNAL_SERVER_ERROR: BACKEND_URL is not configured",
    ]);
  });

  it("does not log a visitor who isn't signed in", async () => {
    vi.mocked(verifySupabaseSession).mockResolvedValue(null);

    expect((await listLibrary()).status).toBe(401);

    expect(logged("error")).toEqual([]);
  });
});

describe("broken requests", () => {
  it("logs one short line when the browser leaves in the middle", async () => {
    const socket = net.connect(port, "127.0.0.1").on("error", () => {});
    socket.write(
      "POST /api/trpc/x?input=private HTTP/1.1\r\nHost: a\r\n" +
        'Content-Type: application/json\r\nContent-Length: 500\r\n\r\n{"a":',
    );
    setTimeout(() => socket.destroy(), 50);

    await vi.waitFor(() => expect(logged("warn")).toHaveLength(1));

    expect(logged("warn")).toEqual([
      "[http] POST /api/trpc/x refused (400): request aborted",
    ]);
    expect(logged("error")).toEqual([]);
  });

  it("answers broken JSON with 400 and no stack trace", async () => {
    const response = await fetch(`http://127.0.0.1:${port}/api/trpc/x`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"a":',
    });

    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("node_modules");
    await vi.waitFor(() => expect(logged("warn")).toHaveLength(1));
    expect(logged("error")).toEqual([]);
  });
});

describe("pages and files", () => {
  it.each([
    "POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 50\r\n\r\nhalf",
    "POST /sign-in HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nab",
    "GET /robots.txt HTTP/1.1\r\nHost: a\r\nContent-Length: 5\r\n\r\na",
  ])("logs no error when a caller ends a request halfway: %j", async half => {
    await new Promise<void>(resolve => {
      const socket = net.connect(port, "127.0.0.1", () => socket.end(half));
      socket.on("error", () => {}).on("close", () => resolve());
      socket.resume();
    });
    // The next answer comes after whatever the first request led to.
    expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200);

    expect(logged("error")).toEqual([]);
    expect(logged("warn").length).toBeLessThanOrEqual(1);
    expect(logged("warn").join()).not.toContain("\n");
  });

  it.each([
    ["a missing", () => {}],
    // A link to itself can't be read by anybody, not even by root.
    ["an unreadable", (file: string) => fs.symlinkSync(file, file)],
  ])("logs %s index.html as our error", async (_, replace) => {
    const file = path.join(dist, "index.html");
    fs.rmSync(file);
    replace(file);

    const response = await fetch(`http://127.0.0.1:${port}/dashboard`);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
    expect(logged("error")).toHaveLength(1);
    expect(logged("error")[0]).toContain("[http] GET /dashboard failed:");
    expect(logged("warn")).toEqual([]);
  });

  it("cuts an answer that fails halfway, and logs it once", async () => {
    const answer = fetch(`http://127.0.0.1:${port}/half`).then(r => r.text());

    await expect(answer).rejects.toThrow();
    expect(logged("error")).toEqual([
      expect.stringContaining("[http] GET /half failed:"),
    ]);
  });
});

describe("missingSettings", () => {
  const complete = {
    BACKEND_URL: "https://backend.test",
    VITE_SUPABASE_URL: "https://db.test",
    VITE_SUPABASE_ANON_KEY: "anon",
    ANTHROPIC_API_KEY: "key",
  };

  it("names the settings that are absent or empty", () => {
    expect(missingSettings(complete)).toEqual([]);
    expect(
      missingSettings({ ...complete, BACKEND_URL: undefined, ANTHROPIC_API_KEY: " " }),
    ).toEqual(["BACKEND_URL", "ANTHROPIC_API_KEY"]);
  });

  it("does not take a name with a space at the end for the real one", () => {
    const { BACKEND_URL, ...rest } = complete;
    expect(missingSettings({ ...rest, "BACKEND_URL ": BACKEND_URL })).toEqual([
      "BACKEND_URL",
    ]);
  });
});
