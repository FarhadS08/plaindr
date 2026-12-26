/**
 * Measures one checkout and writes its numbers to a file.
 *
 *   node scripts/quality/measure.mjs --checkout . --out new.json
 *
 * --part             website, backend, speed or browser; can be repeated.
 *                    Without it everything is measured.
 * --browser-metrics  the file the browser suite wrote (QUALITY_BROWSER_OUT)
 *
 * The checkout needs its packages installed. The website build is written to
 * its dist folder, as always.
 *
 * A number that can't be measured is left out and its reason noted; whether
 * that matters is for compare.mjs to say.
 */

import path from "node:path";
import { parseArgs } from "node:util";

import { writeMeasurement } from "./measurement.mjs";
import { BROWSER_METRICS } from "./metrics.mjs";
import { measureApiTimings } from "./measuring/api-timings.mjs";
import { measureBackendTests } from "./measuring/backend-tests.mjs";
import { readBrowserMetrics } from "./measuring/browser.mjs";
import { measureBundle } from "./measuring/bundle.mjs";
import { run } from "./measuring/command.mjs";
import { measurePythonVulnerabilities } from "./measuring/python-vulnerabilities.mjs";
import { measureRuffWarnings } from "./measuring/ruff.mjs";
import { measureSourceFiles } from "./measuring/source-files.mjs";
import { measureTypeErrors } from "./measuring/type-errors.mjs";
import { measureVulnerabilities } from "./measuring/vulnerabilities.mjs";
import { measureWebsiteTests } from "./measuring/website-tests.mjs";

const { values: options } = parseArgs({
  options: {
    checkout: { type: "string", default: "." },
    out: { type: "string" },
    part: { type: "string", multiple: true },
    "browser-metrics": { type: "string" },
  },
});
if (!options.out) throw new Error("--out is needed");

const PARTS = {
  website: [
    {
      measure: measureWebsiteTests,
      names: [
        "website_tests_passed",
        "website_tests_failed",
        "website_coverage_pct",
        "website_uncovered_lines",
      ],
    },
    { measure: measureTypeErrors, names: ["type_errors"] },
    {
      measure: measureBundle,
      names: ["first_load_js_kb_gzip", "total_js_kb_gzip", "css_kb_gzip"],
    },
    {
      measure: measureSourceFiles,
      names: ["longest_source_file_lines", "source_files_over_500_lines"],
    },
    { measure: measureVulnerabilities, names: ["vulnerable_packages_high"] },
  ],
  backend: [
    {
      measure: measureBackendTests,
      names: [
        "backend_tests_passed",
        "backend_tests_failed",
        "backend_coverage_pct",
        "backend_uncovered_lines",
      ],
    },
    { measure: measureRuffWarnings, names: ["ruff_warnings"] },
    {
      measure: measurePythonVulnerabilities,
      names: ["vulnerable_python_packages"],
    },
  ],
  speed: [
    {
      measure: measureApiTimings,
      names: ["api_policies_ms", "api_companies_ms", "api_recent_changes_ms"],
    },
  ],
  browser: [{ measure: measureBrowser, names: BROWSER_METRICS }],
};

function measureBrowser() {
  const file = options["browser-metrics"];
  if (!file) throw new Error("the browser suite did not run");
  return readBrowserMetrics(path.resolve(file));
}

async function measureParts(names, checkout) {
  const metrics = {};
  const unavailable = {};
  // One after the other: a busy machine would distort the timings.
  for (const { measure, names: expected } of names.flatMap(partSteps)) {
    let reason = "the tool did not report it";
    try {
      Object.assign(metrics, await measure(checkout));
    } catch (error) {
      reason = error.message;
      console.error(`Could not measure ${expected.join(", ")}:\n${reason}\n`);
    }
    for (const name of expected.filter(name => !(name in metrics))) {
      unavailable[name] = reason.split("\n").at(-1);
    }
  }
  return { metrics, unavailable };
}

function partSteps(name) {
  if (!Object.hasOwn(PARTS, name)) throw new Error(`Unknown part: ${name}`);
  return PARTS[name];
}

const checkout = path.resolve(options.checkout);
const { stdout } = await run("git", ["rev-parse", "HEAD"], { cwd: checkout });
const measured = await measureParts(
  options.part ?? Object.keys(PARTS),
  checkout
);
writeMeasurement(options.out, { sha: stdout.trim(), ...measured });
console.log(JSON.stringify(measured, null, 2));
