import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import {
  SUPABASE_URL,
  WEBSITE_PORT,
  WEBSITE_URL,
} from "./e2e/support/addresses";

const root = import.meta.dirname;
// Not dist/: that is the real build, whose size others measure. Inside the
// project, because the server looks for its packages in node_modules above it.
const buildDir = path.join(root, ".cache", "browser-suite");

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./.cache/browser-results",
  forbidOnly: !!process.env.CI,
  // Load times are only comparable when nothing else runs at the same time.
  workers: 1,
  reporter: [["list"], ["./e2e/support/qualityReporter.ts"]],
  // The library page asks four times over about seven seconds before it
  // reports a failure.
  expect: { timeout: 15_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL: WEBSITE_URL,
    locale: "en-US",
    timezoneId: "UTC",
    serviceWorkers: "block",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    launchOptions: {
      // A second lock behind the request interception: the browser can't
      // find any other computer.
      args: [
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      ],
    },
  },
  projects: [
    { name: "logic", testDir: "./e2e/logic" },
    { name: "journeys", testDir: "./e2e/journeys" },
    { name: "speed", testDir: "./e2e/speed" },
  ],
  webServer: {
    // The same steps as "build" and "start", with another output folder.
    command: [
      `vite build --outDir "${buildDir}/public"`,
      `esbuild server/_core/index.ts --platform=node --packages=external --bundle --format=esm --outdir="${buildDir}"`,
      `node "${buildDir}/index.js"`,
    ].join(" && "),
    url: WEBSITE_URL,
    timeout: 180_000,
    env: {
      PATH: `${path.join(root, "node_modules", ".bin")}${path.delimiter}${process.env.PATH}`,
      NODE_ENV: "production",
      PORT: String(WEBSITE_PORT),
      // Settings from the environment win over a local .env file, so a
      // developer's real addresses and keys never end up in this build. An
      // empty VITE_API_URL makes the website call its own address.
      VITE_SUPABASE_URL: SUPABASE_URL,
      VITE_SUPABASE_ANON_KEY: "not-a-real-key",
      VITE_API_URL: "",
      VITE_ANALYTICS_ENDPOINT: "",
      VITE_ANALYTICS_WEBSITE_ID: "",
      DOTENV_CONFIG_PATH: "/dev/null",
    },
  },
});
