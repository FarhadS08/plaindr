import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const TEN_MINUTES = 10 * 60 * 1000;

/**
 * No test, build or timing may reach the real database. These also win over a
 * developer's .env file.
 */
const PLACEHOLDERS = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_KEY: "test-only-not-a-key",
  VITE_SUPABASE_URL: "https://example.supabase.co",
  VITE_SUPABASE_ANON_KEY: "test-only-not-a-key",
};

/**
 * Runs a program and returns its exit code and output. Most tools exit with
 * an error when they find something to count, so that alone is no failure.
 */
export function run(program, args, { cwd, env = {} }) {
  return new Promise((resolve, reject) => {
    const options = {
      cwd,
      env: { ...process.env, ...PLACEHOLDERS, ...env },
      maxBuffer: 256 * 1024 * 1024,
      timeout: TEN_MINUTES,
    };
    execFile(program, args, options, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") {
        reject(
          new Error(`${program} ${args[0]} did not finish: ${error.message}`)
        );
        return;
      }
      resolve({ exitCode: error?.code ?? 0, stdout, stderr });
    });
  });
}

export async function withTempDir(use) {
  const dir = mkdtempSync(path.join(tmpdir(), "quality-"));
  try {
    return await use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The end of what a program printed: enough to see why it failed. */
export function lastLines({ stdout, stderr }) {
  return `${stdout}\n${stderr}`.trim().split("\n").slice(-15).join("\n");
}

/**
 * Test programs also fail for errors outside of any test, such as one that
 * nothing caught. Then no test is counted as failed, but the run is.
 */
export function atLeastOneIfFailed(failedTests, exitCode) {
  return exitCode === 0 ? failedTests : Math.max(failedTests, 1);
}
