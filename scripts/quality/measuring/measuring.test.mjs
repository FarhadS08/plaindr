import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { countTests as countBackendTests } from "./backend-tests.mjs";
import { readBrowserMetrics } from "./browser.mjs";
import { measureBuiltWebsite } from "./bundle.mjs";
import { withTempDir } from "./command.mjs";
import { isSourceFile } from "./source-files.mjs";
import { countVulnerablePackages } from "./python-vulnerabilities.mjs";
import { countTypeErrors } from "./type-errors.mjs";
import { countSeriousPackages } from "./vulnerabilities.mjs";
import { countTests as countWebsiteTests } from "./website-tests.mjs";

describe("website tests", () => {
  const results = (...testResults) => ({
    numPassedTests: 5,
    numFailedTests: testResults
      .flatMap(file => file.assertionResults)
      .filter(test => test.status === "failed").length,
    testResults,
  });
  const file = (status, ...tests) => ({
    status,
    assertionResults: tests.map(result => ({ status: result })),
  });
  const failures = (report, exitCode) =>
    countWebsiteTests(report, exitCode).website_tests_failed;

  it("counts a file that can't be loaded as a failure", () => {
    const report = results(
      file("failed", "failed"),
      file("failed"),
      file("passed", "passed")
    );
    assert.deepEqual(countWebsiteTests(report, 1), {
      website_tests_passed: 5,
      website_tests_failed: 2,
    });
  });

  it("counts a file whose preparation or clean-up fails", () => {
    assert.equal(failures(results(file("failed", "passed", "skipped")), 1), 1);
  });

  it("counts a run that fails outside of any test", () => {
    assert.equal(failures(results(file("passed", "passed")), 1), 1);
    assert.equal(failures(results(file("passed", "passed")), 0), 0);
  });
});

describe("backend tests", () => {
  const xml = (errors, failures) =>
    `<testsuites name="pytest tests"><testsuite name="pytest" errors="${errors}" failures="${failures}" skipped="3" tests="10" time="1">`;

  it("counts neither skipped nor broken tests as passed", () => {
    assert.deepEqual(countBackendTests(xml(1, 2), 1), {
      backend_tests_passed: 4,
      backend_tests_failed: 3,
    });
  });

  it("counts a run that fails outside of any test", () => {
    assert.equal(countBackendTests(xml(0, 0), 3).backend_tests_failed, 1);
  });
});

describe("vulnerable Python packages", () => {
  it("counts each package with a known hole once", () => {
    const output = JSON.stringify({
      dependencies: [
        { name: "a", version: "1", vulns: [{ id: "x" }, { id: "y" }] },
        { name: "b", version: "1", vulns: [] },
      ],
    });
    assert.equal(countVulnerablePackages(output), 1);
  });

  it("knows a clean report from no report", () => {
    assert.equal(countVulnerablePackages('{"dependencies":[]}'), undefined);
    assert.equal(countVulnerablePackages("connection refused"), undefined);
  });
});

describe("type errors", () => {
  it("counts errors, not the lines that explain them", () => {
    const output =
      "a.ts(1,1): error TS2322: Type 'x'.\n  Type 'x' is wrong.\nb.ts(2,1): error TS1005: ';' expected.\n";
    assert.equal(countTypeErrors(output), 2);
  });
});

describe("vulnerable packages", () => {
  const report = advisories =>
    JSON.stringify({ advisories, metadata: { vulnerabilities: {} } });

  it("counts packages once, and only serious holes", () => {
    const output = report({
      1: { module_name: "a", severity: "high" },
      2: { module_name: "a", severity: "critical" },
      3: { module_name: "b", severity: "moderate" },
    });
    assert.equal(countSeriousPackages(output), 1);
  });

  it("knows a clean report from no report", () => {
    assert.equal(countSeriousPackages(report({})), 0);
    assert.equal(
      countSeriousPackages("ERR_PNPM_AUDIT_BAD_RESPONSE"),
      undefined
    );
    assert.equal(countSeriousPackages('{"error":{"code":"x"}}'), undefined);
  });
});

describe("source files", () => {
  it("leaves out tests and everything that isn't code", () => {
    const files = [
      "server/routers.ts",
      "backend/src/plaindr/config.py",
      "server/tags.test.ts",
      "backend/tests/conftest.py",
      "e2e/support/account.ts",
      "pnpm-lock.yaml",
    ];
    assert.deepEqual(files.filter(isSourceFile), files.slice(0, 2));
  });
});

describe("bundle", () => {
  it("tells the first page's scripts from those loaded later", () =>
    withTempDir(async dir => {
      mkdirSync(path.join(dir, "assets"));
      const write = (name, text) => writeFileSync(path.join(dir, name), text);
      write(
        "index.html",
        '<script type="module" src="/assets/index.js"></script>'
      );
      write("assets/index.js", "a");
      write("assets/later.js", "b");
      write("assets/index.css", "c");

      const sizes = measureBuiltWebsite(dir);
      assert.equal(sizes.total_js_kb_gzip, 2 * sizes.first_load_js_kb_gzip);
      assert.ok(sizes.css_kb_gzip > 0);
    }));
});

describe("browser suite", () => {
  const read = metrics =>
    withTempDir(async dir => {
      const file = path.join(dir, "browser.json");
      writeFileSync(file, JSON.stringify({ metrics }));
      return readBrowserMetrics(file);
    });

  it("takes over the suite's numbers", async () => {
    const metrics = { journeys_passed: 3, page_errors: 0 };
    assert.deepEqual(await read(metrics), metrics);
  });

  it("does not believe the zeros of a suite that never started", () =>
    assert.rejects(read({ journeys_passed: 0, page_errors: 0 }), /no journey/));
});
