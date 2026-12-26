/**
 * Compares two builds and exits with 1 if the new one may not go live.
 *
 *   node scripts/quality/compare.mjs --base now.json --head new.json
 *
 * --base and --head can be repeated, one file per part of the measurement.
 * --branch         name of the branch; claude/maintenance-* must improve
 * --messages       file with the change's commit messages, newest first
 * --report         file the Markdown report is added to
 * --first-comparison  the current version is older than this check, so numbers
 *                  it can't have are accepted as new
 */

import { appendFileSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { readMeasurement } from "./measurement.mjs";
import { findRemovedTests } from "./removed-tests.mjs";
import { renderReport } from "./report.mjs";
import { judge } from "./verdict.mjs";

const { values: options } = parseArgs({
  options: {
    base: { type: "string", multiple: true },
    head: { type: "string", multiple: true },
    branch: { type: "string", default: "" },
    messages: { type: "string" },
    report: { type: "string" },
    "first-comparison": { type: "boolean", default: false },
  },
});
if (!options.base || !options.head) {
  throw new Error("Both --base and --head are needed");
}

const verdict = judge({
  base: readMeasurement(options.base),
  head: readMeasurement(options.head),
  branch: options.branch,
  removedTests: options.messages
    ? findRemovedTests(readFileSync(options.messages, "utf8"))
    : null,
  firstComparison: options["first-comparison"],
});

const report = renderReport(verdict);
console.log(report);
if (options.report) appendFileSync(options.report, report);
process.exitCode = verdict.passed ? 0 : 1;
