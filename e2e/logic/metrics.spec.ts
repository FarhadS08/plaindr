import { expect, test } from "@playwright/test";
import {
  browserMetrics,
  hasPassed,
  median,
  type FinishedTest,
} from "../support/metrics";

function journey(overrides: Partial<FinishedTest> = {}): FinishedTest {
  return { project: "journeys", passed: true, measurements: [], ...overrides };
}

test("the median ignores a single slow load", () => {
  expect(median([120, 5000, 100])).toBe(120);
  expect(median([10, 20, 30, 40])).toBe(25);
});

test("the median of nothing is an error, not a number", () => {
  expect(() => median([])).toThrow();
});

test("journeys are counted by result, other tests aren't counted", () => {
  const metrics = browserMetrics([
    journey(),
    journey({ passed: false }),
    journey(),
    { project: "speed", passed: false, measurements: [] },
    { project: "logic", passed: true, measurements: [] },
  ]);
  expect(metrics).toMatchObject({ journeys_passed: 2, journeys_failed: 1 });
});

test("only a test that ran and succeeded has passed", () => {
  expect(hasPassed("expected", "passed")).toBe(true);
  // test.skip and test.fixme
  expect(hasPassed("skipped", "skipped")).toBe(false);
  // test.fail: it is expected to fail, and does
  expect(hasPassed("expected", "failed")).toBe(false);
  expect(hasPassed("flaky", "passed")).toBe(false);
  // the run was cut short
  expect(hasPassed("skipped", undefined)).toBe(false);
});

test("violations and page errors are added up over all journeys", () => {
  const metrics = browserMetrics([
    journey({
      measurements: [
        { name: "accessibility_violations", value: 3 },
        { name: "page_errors", value: 0 },
      ],
    }),
    journey({
      passed: false,
      measurements: [
        { name: "accessibility_violations", value: 4 },
        { name: "page_errors", value: 2 },
      ],
    }),
  ]);
  expect(metrics).toMatchObject({
    accessibility_violations: 7,
    page_errors: 2,
  });
});

test("a load time that wasn't measured is left out, never zero", () => {
  const metrics = browserMetrics([
    journey(),
    {
      project: "speed",
      passed: true,
      measurements: [{ name: "home_ready_ms", value: 321 }],
    },
  ]);
  expect(metrics.home_ready_ms).toBe(321);
  expect(metrics).not.toHaveProperty("policies_ready_ms");
});
