import path from "node:path";

import { lastLines, run } from "./command.mjs";

/**
 * The rules come from the version this script belongs to, for both builds.
 * Otherwise switching off a rule would look like fewer warnings.
 */
const RULES = path.join(import.meta.dirname, "../../../backend/pyproject.toml");

export async function measureRuffWarnings(checkout) {
  const result = await run(
    "uv",
    [
      "run",
      "--frozen",
      "ruff",
      "check",
      ".",
      `--config=${RULES}`,
      "--exit-zero",
      "--output-format=json",
    ],
    { cwd: path.join(checkout, "backend") }
  );
  if (result.exitCode !== 0) throw new Error(lastLines(result));
  return { ruff_warnings: JSON.parse(result.stdout).length };
}
