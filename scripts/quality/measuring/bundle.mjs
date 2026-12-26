import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { lastLines, run } from "./command.mjs";

/** Runs the same build as production, so a build that breaks has no sizes. */
export async function measureBundle(checkout) {
  const result = await run("pnpm", ["run", "build"], { cwd: checkout });
  if (result.exitCode !== 0) throw new Error(lastLines(result));
  return measureBuiltWebsite(path.join(checkout, "dist/public"));
}

export function measureBuiltWebsite(folder) {
  const files = readdirSync(folder, { recursive: true }).map(file =>
    file.split(path.sep).join("/")
  );
  const kilobytes = names =>
    names
      .map(name => gzipSync(readFileSync(path.join(folder, name))).length)
      .reduce((total, bytes) => total + bytes, 0) / 1000;

  const scripts = files.filter(file => file.endsWith(".js"));
  const page = readFileSync(path.join(folder, "index.html"), "utf8");
  const firstScripts = scripts.filter(script => page.includes(`"/${script}"`));
  if (firstScripts.length === 0) {
    throw new Error("index.html loads no script of its own");
  }
  return {
    first_load_js_kb_gzip: kilobytes(firstScripts),
    total_js_kb_gzip: kilobytes(scripts),
    css_kb_gzip: kilobytes(files.filter(file => file.endsWith(".css"))),
  };
}
