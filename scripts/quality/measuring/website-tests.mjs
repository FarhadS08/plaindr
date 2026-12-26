import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { atLeastOneIfFailed, lastLines, run, withTempDir } from "./command.mjs";

/** These two read the live database, which a pull request must not reach. */
const NEEDS_LIVE_DATABASE = [
  "server/supabase.test.ts",
  "server/supabase-service.test.ts",
];

/**
 * Named here instead of in the project's settings, so that both builds are
 * measured over the same files, tested or not.
 */
const COVERAGE_OPTIONS = [
  "--coverage.enabled",
  "--coverage.provider=v8",
  "--coverage.all",
  "--coverage.reportOnFailure",
  "--coverage.reporter=json-summary",
  ...["client/src", "server", "shared"].map(
    folder => `--coverage.include=${folder}/**/*.{ts,tsx}`
  ),
  "--coverage.exclude=**/*.{test,spec}.{ts,tsx}",
  "--coverage.exclude=**/*.d.ts",
];

export function measureWebsiteTests(checkout) {
  return withTempDir(async dir => {
    const resultFile = path.join(dir, "tests.json");
    const result = await run(
      "pnpm",
      [
        "exec",
        "vitest",
        "run",
        "--reporter=json",
        `--outputFile=${resultFile}`,
        ...NEEDS_LIVE_DATABASE.map(file => `--exclude=${file}`),
        ...(canMeasureCoverage(checkout)
          ? [...COVERAGE_OPTIONS, `--coverage.reportsDirectory=${dir}`]
          : []),
      ],
      { cwd: checkout }
    );
    if (!existsSync(resultFile)) throw new Error(lastLines(result));
    return {
      ...countTests(readJson(resultFile), result.exitCode),
      ...readCoverage(path.join(dir, "coverage-summary.json")),
    };
  });
}

/** Without the package vitest runs no tests at all, so leave coverage out. */
function canMeasureCoverage(checkout) {
  return existsSync(path.join(checkout, "node_modules/@vitest/coverage-v8"));
}

export function countTests(
  { numPassedTests, numFailedTests, testResults },
  exitCode
) {
  // A file can fail without a failed test: when it can't be loaded, or when
  // the code that runs before or after its tests breaks.
  const brokenFiles = testResults.filter(
    ({ status, assertionResults }) =>
      status === "failed" &&
      !assertionResults.some(test => test.status === "failed")
  );
  return {
    website_tests_passed: numPassedTests,
    website_tests_failed: atLeastOneIfFailed(
      numFailedTests + brokenFiles.length,
      exitCode
    ),
  };
}

function readCoverage(file) {
  if (!existsSync(file)) return {};
  const { lines } = readJson(file).total;
  return {
    website_coverage_pct: lines.pct,
    website_uncovered_lines: lines.total - lines.covered,
  };
}

const readJson = file => JSON.parse(readFileSync(file, "utf8"));
