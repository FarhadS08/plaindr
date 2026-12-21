/**
 * What the website writes to its log. In December 2026 every Library request
 * failed for lack of BACKEND_URL without a single log line, while visitors
 * closing their browser showed up as errors with a full stack trace.
 */
import { createServer, type Server } from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./_core/app";
import { ENV, missingSettings } from "./_core/env";
import { verifySupabaseSession } from "./_core/supabaseAuth";

vi.mock("./_core/supabaseAuth", () => ({ verifySupabaseSession: vi.fn() }));

let server: Server;
let port: number;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const app = createApp();
  app.set("env", "production"); // Express prints nothing in test mode
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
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
