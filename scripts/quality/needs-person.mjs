/**
 * Exits with 1 if a change touches the checks themselves, so that a person has
 * to merge it. Whoever merges automatically runs this first, from a checkout
 * of main: the change's own copy of this file proves nothing.
 *
 *   node scripts/quality/needs-person.mjs --head origin/some-branch
 *
 * --base  what the change is going to be merged into, origin/main by default
 */

import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

import { findGuardedChanges } from "./guarded-files.mjs";

const { values: options } = parseArgs({
  options: {
    base: { type: "string", default: "origin/main" },
    head: { type: "string" },
  },
});
if (!options.head) throw new Error("--head is needed");

const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

const start = git("merge-base", options.base, options.head).trim();
// A moved file has to count in both places, so git must not pair them up.
const files = git(
  ...["diff", "--name-only", "--no-renames", "-z", start, options.head]
)
  .split("\0")
  .filter(Boolean);
const guarded = findGuardedChanges(files, {
  before: file => git("show", `${start}:${file}`),
  after: file => git("show", `${options.head}:${file}`),
});

if (guarded.length > 0) {
  console.log(
    `A person has to merge this, because it changes the checks themselves:\n${guarded.map(file => `- ${JSON.stringify(file)}`).join("\n")}`
  );
  process.exitCode = 1;
} else {
  console.log("The checks themselves are unchanged.");
}
