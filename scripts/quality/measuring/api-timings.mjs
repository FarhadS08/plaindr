import { readFileSync } from "node:fs";
import path from "node:path";

import { lastLines, run, withTempDir } from "./command.mjs";

const SCRIPT = path.join(import.meta.dirname, "api_timings.py");

export function measureApiTimings(checkout) {
  return withTempDir(async dir => {
    const resultFile = path.join(dir, "timings.json");
    const result = await run(
      "uv",
      ["run", "--frozen", "python", SCRIPT, resultFile],
      { cwd: path.join(checkout, "backend") }
    );
    if (result.exitCode !== 0) throw new Error(lastLines(result));
    return JSON.parse(readFileSync(resultFile, "utf8"));
  });
}
