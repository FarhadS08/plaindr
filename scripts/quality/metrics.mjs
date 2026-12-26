/**
 * What builds are compared on, and how much worse each number may get.
 *
 * `better` says which direction is good. A number counts as changed only
 * beyond the larger of its two tolerances: `absolute` in its own unit,
 * `relative` as a share of the current value.
 *
 * Counts have no tolerance. Sizes allow for a small bug fix, not a feature's
 * worth of code. Timings are generous, because the machines that measure them
 * are shared: only a slowdown a person could notice should stop a build.
 *
 * `limit` keeps small losses from adding up over many builds. Past it, a number
 * may not get worse at all. When a number has clearly improved, move its limit
 * along, so that the gain is kept.
 */

const count = { unit: "", absolute: 0, relative: 0 };
const size = { unit: "kB", better: "lower", absolute: 1, relative: 0.01 };
const pageTime = { unit: "ms", better: "lower", absolute: 300, relative: 0.5 };
const apiTime = {
  unit: "ms",
  better: "lower",
  absolute: 8,
  relative: 0.5,
  limit: 50,
};

const mustBeZero = { ...count, better: "lower", mustBeZero: true };
const fewer = { ...count, better: "lower" };
const tests = { ...count, better: "higher", countsTests: true };

const coverage = { unit: "%", better: "higher", relative: 0 };
// Explains a lower coverage and shows progress. It must not block by itself:
// new code always brings a few lines that no test runs.
const uncovered = { ...fewer, absolute: 10, neverBlocks: true };

export const METRICS = [
  {
    name: "website_tests_passed",
    label: "Website tests passed",
    failures: "website_tests_failed",
    ...tests,
  },
  {
    name: "website_tests_failed",
    label: "Website tests failed",
    ...mustBeZero,
  },
  {
    name: "backend_tests_passed",
    label: "Backend tests passed",
    failures: "backend_tests_failed",
    ...tests,
  },
  {
    name: "backend_tests_failed",
    label: "Backend tests failed",
    ...mustBeZero,
  },
  {
    name: "journeys_passed",
    label: "User journeys passed",
    failures: "journeys_failed",
    ...tests,
  },
  { name: "journeys_failed", label: "User journeys failed", ...mustBeZero },
  { name: "type_errors", label: "Type errors", ...mustBeZero },
  {
    name: "website_coverage_pct",
    label: "Website code covered by tests",
    uncoveredLines: "website_uncovered_lines",
    ...coverage,
    // Room for a new page. Pages are covered by the journeys, not counted here.
    absolute: 1,
    limit: 16,
  },
  {
    name: "website_uncovered_lines",
    label: "Website lines no test runs",
    ...uncovered,
  },
  {
    name: "backend_coverage_pct",
    label: "Backend code covered by tests",
    uncoveredLines: "backend_uncovered_lines",
    ...coverage,
    absolute: 0.25,
    limit: 77,
  },
  {
    name: "backend_uncovered_lines",
    label: "Backend lines no test runs",
    ...uncovered,
  },
  { name: "page_errors", label: "Errors in the browser", ...fewer },
  {
    name: "accessibility_violations",
    label: "Accessibility problems",
    ...fewer,
  },
  {
    name: "vulnerable_packages_high",
    label: "Website packages with serious security holes",
    ...fewer,
  },
  {
    name: "vulnerable_python_packages",
    label: "Python packages with security holes",
    ...fewer,
  },
  {
    name: "home_ready_ms",
    label: "Home page ready",
    ...pageTime,
    limit: 1500,
  },
  {
    name: "policies_ready_ms",
    label: "Policies page ready",
    ...pageTime,
    limit: 2500,
  },
  { name: "api_policies_ms", label: "Policy list answers", ...apiTime },
  { name: "api_companies_ms", label: "Company list answers", ...apiTime },
  { name: "api_recent_changes_ms", label: "Recent changes answer", ...apiTime },
  {
    name: "first_load_js_kb_gzip",
    label: "Script needed for the first page",
    ...size,
    limit: 255,
  },
  {
    name: "total_js_kb_gzip",
    label: "All scripts",
    ...size,
    // Nobody loads all of it. Splitting it up makes the sum larger and the
    // first page faster.
    relative: 0.15,
    limit: 600,
  },
  { name: "css_kb_gzip", label: "Styles", ...size, limit: 35 },
  { name: "ruff_warnings", label: "Python style warnings", ...fewer },
  {
    name: "source_files_over_500_lines",
    label: "Source files over 500 lines",
    ...fewer,
  },
  {
    name: "longest_source_file_lines",
    label: "Longest source file",
    ...fewer,
    unit: "lines",
    absolute: 20,
    limit: 1660,
  },
];

export const BROWSER_METRICS = [
  "journeys_passed",
  "journeys_failed",
  "accessibility_violations",
  "page_errors",
  "home_ready_ms",
  "policies_ready_ms",
];

// test: a change to the rules themselves
