import { readFileSync } from "node:fs";
import path from "node:path";

import { lastLines, run } from "./command.mjs";

const SOURCE = /\.(tsx?|jsx?|mjs|py|css)$/;
const TEST = /(^|\/)(tests?|e2e)\/|\.(test|spec)\./;
const LONG = 500;

export async function measureSourceFiles(checkout) {
  const result = await run("git", ["ls-files", "-z"], { cwd: checkout });
  if (result.exitCode !== 0) throw new Error(lastLines(result));
  const lengths = result.stdout
    .split("\0")
    .filter(isSourceFile)
    .map(file => countLines(readFileSync(path.join(checkout, file), "utf8")));
  return {
    longest_source_file_lines: Math.max(...lengths),
    source_files_over_500_lines: lengths.filter(lines => lines > LONG).length,
  };
}

export const isSourceFile = file => SOURCE.test(file) && !TEST.test(file);

const countLines = text => text.replace(/\n$/, "").split("\n").length;
