import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { atLeastOneIfFailed, lastLines, run, withTempDir } from "./command.mjs";

const PYTEST_COV = "pytest-cov==7.0.0";

export function measureBackendTests(checkout) {
  return withTempDir(async dir => {
    const resultFile = path.join(dir, "tests.xml");
    const coverageFile = path.join(dir, "coverage.json");
    const result = await run(
      "uv",
      [
        "run",
        "--frozen",
        "--with",
        PYTEST_COV,
        "python",
        "-m",
        "pytest",
        "-q",
        `--junitxml=${resultFile}`,
        "--cov=plaindr",
        `--cov-report=json:${coverageFile}`,
      ],
      {
        cwd: path.join(checkout, "backend"),
        env: { COVERAGE_FILE: path.join(dir, "coverage.data") },
      }
    );
    if (!existsSync(resultFile)) throw new Error(lastLines(result));
    return {
      ...countTests(readFileSync(resultFile, "utf8"), result.exitCode),
      ...readCoverage(coverageFile),
    };
  });
}

export function countTests(junitXml, exitCode) {
  const [suite] = /<testsuite [^>]*>/.exec(junitXml);
  const count = name => Number(new RegExp(` ${name}="(\\d+)"`).exec(suite)[1]);
  const failed = count("failures") + count("errors");
  return {
    backend_tests_passed: count("tests") - failed - count("skipped"),
    backend_tests_failed: atLeastOneIfFailed(failed, exitCode),
  };
}

function readCoverage(file) {
  if (!existsSync(file)) return {};
  const { totals } = JSON.parse(readFileSync(file, "utf8"));
  return {
    backend_coverage_pct: totals.percent_covered,
    backend_uncovered_lines: totals.missing_lines,
  };
}
