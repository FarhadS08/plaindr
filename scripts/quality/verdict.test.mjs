import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { METRICS } from "./metrics.mjs";
import { judge } from "./verdict.mjs";

/** A build where every metric exists; tests change only what they are about. */
const healthy = {
  website_tests_passed: 230,
  website_tests_failed: 0,
  backend_tests_passed: 700,
  backend_tests_failed: 0,
  website_coverage_pct: 30,
  backend_coverage_pct: 78,
  website_uncovered_lines: 25000,
  backend_uncovered_lines: 1500,
  type_errors: 0,
  ruff_warnings: 18,
  first_load_js_kb_gzip: 243,
  total_js_kb_gzip: 517,
  css_kb_gzip: 30,
  longest_source_file_lines: 1639,
  source_files_over_500_lines: 12,
  vulnerable_packages_high: 26,
  api_policies_ms: 12,
  api_companies_ms: 4,
  api_recent_changes_ms: 3,
  vulnerable_python_packages: 0,
  journeys_passed: 8,
  journeys_failed: 0,
  accessibility_violations: 5,
  page_errors: 0,
  home_ready_ms: 900,
  policies_ready_ms: 1100,
};

const without = (metrics, ...names) =>
  Object.fromEntries(
    Object.entries(metrics).filter(([name]) => !names.includes(name))
  );

function judgeChange(changes, options = {}) {
  return judge({
    base: { sha: "a", metrics: healthy, unavailable: {} },
    head: { sha: "b", metrics: { ...healthy, ...changes }, unavailable: {} },
    branch: "fix/something",
    removedTests: null,
    ...options,
  });
}

const statusOf = (verdict, name) =>
  verdict.results.find(result => result.name === name).status;

describe("judge", () => {
  it("covers every metric that has a rule", () => {
    assert.deepEqual(
      Object.keys(healthy).sort(),
      METRICS.map(metric => metric.name).sort()
    );
  });

  it("accepts a build that is exactly as good", () => {
    assert.equal(judgeChange({}).passed, true);
  });

  for (const name of [
    "website_tests_failed",
    "backend_tests_failed",
    "type_errors",
    "journeys_failed",
  ]) {
    it(`refuses any ${name}, even when the current build has more`, () => {
      const verdict = judgeChange(
        { [name]: 1 },
        {
          base: {
            sha: "a",
            metrics: { ...healthy, [name]: 5 },
            unavailable: {},
          },
        }
      );
      assert.equal(verdict.passed, false);
      assert.equal(statusOf(verdict, name), "worse");
    });
  }

  for (const [name, value] of [
    ["ruff_warnings", 19],
    ["vulnerable_packages_high", 27],
    ["accessibility_violations", 6],
    ["page_errors", 1],
    ["source_files_over_500_lines", 13],
    ["journeys_passed", 7],
    ["vulnerable_python_packages", 1],
    ["first_load_js_kb_gzip", 250],
    ["home_ready_ms", 2000],
    ["api_policies_ms", 60],
  ]) {
    it(`refuses ${name} going from ${healthy[name]} to ${value}`, () => {
      const verdict = judgeChange({ [name]: value });
      assert.equal(verdict.passed, false);
      assert.equal(statusOf(verdict, name), "worse");
    });
  }

  for (const [name, value] of [
    ["first_load_js_kb_gzip", 244],
    // Loading pages on demand splits the scripts, and small files pack worse.
    ["total_js_kb_gzip", 553],
    ["home_ready_ms", 1100],
    // Triple the time, but only a few milliseconds: jitter, not a slowdown.
    ["api_recent_changes_ms", 9],
  ]) {
    it(`treats ${name} going from ${healthy[name]} to ${value} as noise`, () => {
      const verdict = judgeChange({ [name]: value });
      assert.equal(verdict.passed, true);
      assert.equal(statusOf(verdict, name), "same");
    });
  }

  const baseWithout = (...names) => ({
    base: { sha: "a", metrics: without(healthy, ...names), unavailable: {} },
  });

  it("refuses any build while the current one could not be measured", () => {
    const verdict = judgeChange(
      { home_ready_ms: 60_000 },
      baseWithout("home_ready_ms")
    );
    assert.equal(verdict.passed, false);
    assert.equal(statusOf(verdict, "home_ready_ms"), "missing");
    assert.match(verdict.problems.join("\n"), /[Rr]erun/);
  });

  it("accepts missing numbers of a version from before this check", () => {
    const verdict = judgeChange(
      {},
      { ...baseWithout("home_ready_ms"), firstComparison: true }
    );
    assert.equal(verdict.passed, true);
    assert.equal(statusOf(verdict, "home_ready_ms"), "new");
  });

  it("refuses a build whose metric could not be measured", () => {
    const verdict = judgeChange(
      {},
      {
        head: {
          sha: "b",
          metrics: without(healthy, "css_kb_gzip"),
          unavailable: { css_kb_gzip: "build failed" },
        },
      }
    );
    assert.equal(verdict.passed, false);
    assert.equal(statusOf(verdict, "css_kb_gzip"), "missing");
    assert.match(verdict.problems.join("\n"), /build failed/);
  });

  it("shows a metric that has no rule yet without judging it", () => {
    const verdict = judgeChange({ brand_new_metric: 4 });
    assert.equal(verdict.passed, true);
    assert.equal(statusOf(verdict, "brand_new_metric"), "no rule");
  });
});

describe("limits", () => {
  const passes = (name, before, after) =>
    judgeChange(
      { [name]: after },
      {
        base: {
          sha: "a",
          metrics: { ...healthy, [name]: before },
          unavailable: {},
        },
      }
    ).passed;

  it("stops small losses from adding up over many builds", () => {
    const home = METRICS.find(metric => metric.name === "home_ready_ms");
    let time = 170;
    for (let build = 0; build < 20; build++) {
      const slower = time + Math.max(home.absolute, time * home.relative) - 1;
      if (passes("home_ready_ms", time, slower)) time = slower;
    }
    assert.ok(time <= home.limit, `the home page now takes ${time} ms`);
  });

  it("covers every number that may get worse a little at a time", () => {
    const unlimited = METRICS.filter(
      metric =>
        (metric.absolute || metric.relative) &&
        !metric.neverBlocks &&
        metric.limit === undefined
    );
    assert.deepEqual(unlimited, []);
  });

  it("allows a current build past a limit to stay as it is", () => {
    assert.equal(passes("first_load_js_kb_gzip", 600, 600), true);
    assert.equal(passes("first_load_js_kb_gzip", 600, 590), true);
    assert.equal(passes("first_load_js_kb_gzip", 600, 600.5), false);
  });
});

describe("coverage", () => {
  it("refuses a clear drop that leaves more code untested", () => {
    const verdict = judgeChange({
      website_coverage_pct: 28,
      website_uncovered_lines: 26000,
    });
    assert.equal(verdict.passed, false);
    assert.equal(statusOf(verdict, "website_coverage_pct"), "worse");
  });

  it("allows a page without unit tests", () => {
    const verdict = judgeChange({
      website_coverage_pct: 29.4,
      website_uncovered_lines: 25600,
    });
    assert.equal(verdict.passed, true);
  });

  it("allows a drop that comes from deleting tested code", () => {
    const verdict = judgeChange({
      website_coverage_pct: 15,
      website_uncovered_lines: 24990,
    });
    assert.equal(verdict.passed, true);
    assert.equal(statusOf(verdict, "website_coverage_pct"), "explained");
  });

  it("does not block on the number of untested lines alone", () => {
    const verdict = judgeChange({ website_uncovered_lines: 25900 });
    assert.equal(verdict.passed, true);
    assert.equal(statusOf(verdict, "website_uncovered_lines"), "noted");
  });
});

describe("removed tests", () => {
  const removed = count => ({
    removedTests: { count, reason: "deleted the unused exporter" },
  });

  it("refuses an unexplained drop", () => {
    const verdict = judgeChange({ backend_tests_passed: 697 });
    assert.equal(statusOf(verdict, "backend_tests_passed"), "worse");
    assert.match(verdict.problems.join("\n"), /Tests-removed: 3 /);
  });

  it("adds up both suites and the journeys", () => {
    const verdict = judgeChange(
      {
        backend_tests_passed: 698,
        website_tests_passed: 229,
        journeys_passed: 7,
      },
      removed(4)
    );
    assert.equal(verdict.passed, true);
    assert.equal(statusOf(verdict, "journeys_passed"), "explained");
  });

  for (const count of [2, 4, 9999]) {
    it(`refuses ${count} declared for a drop of 3`, () => {
      const verdict = judgeChange(
        { backend_tests_passed: 697 },
        removed(count)
      );
      assert.equal(verdict.passed, false);
      assert.match(verdict.problems.join("\n"), new RegExp(`says ${count}`));
    });
  }

  it("leaves a large removal to a person, even when it is declared", () => {
    const verdict = judgeChange({ backend_tests_passed: 600 }, removed(100));
    assert.equal(verdict.passed, false);
    assert.match(verdict.problems.join("\n"), /person/);
  });

  it("never accepts a suite without a passing test", () => {
    const verdict = judgeChange({ journeys_passed: 0 }, removed(8));
    assert.equal(verdict.passed, false);
  });

  it("notices a removed test that failed in the current build", () => {
    const base = {
      sha: "a",
      metrics: { ...healthy, journeys_passed: 8, journeys_failed: 2 },
      unavailable: {},
    };
    const verdict = judgeChange({ journeys_passed: 8 }, { base });
    assert.equal(verdict.passed, false);
    assert.equal(statusOf(verdict, "journeys_passed"), "worse");
    assert.equal(judgeChange({ journeys_passed: 10 }, { base }).passed, true);
  });
});

describe("maintenance branches", () => {
  const maintenance = { branch: "claude/maintenance-2026-12-26" };

  it("must show an improvement", () => {
    const verdict = judgeChange({}, maintenance);
    assert.equal(verdict.passed, false);
    assert.match(verdict.problems.join("\n"), /improve/);
  });

  it("may prove it with one more passing test", () => {
    assert.equal(
      judgeChange({ backend_tests_passed: 701 }, maintenance).passed,
      true
    );
  });

  it("may prove it with a metric that got clearly better", () => {
    assert.equal(judgeChange({ ruff_warnings: 0 }, maintenance).passed, true);
  });

  it("may prove it with less untested code", () => {
    const change = { website_uncovered_lines: 24900 };
    assert.equal(judgeChange(change, maintenance).passed, true);
  });

  it("cannot prove it with noise or with a new metric", () => {
    const verdict = judgeChange(
      { home_ready_ms: 850, website_uncovered_lines: 24995 },
      {
        ...maintenance,
        firstComparison: true,
        base: {
          sha: "a",
          metrics: without(healthy, "page_errors"),
          unavailable: {},
        },
      }
    );
    assert.equal(verdict.passed, false);
  });
});
