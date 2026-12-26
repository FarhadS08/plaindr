import type { TestInfo } from "@playwright/test";
import type { TestCase, TestResult } from "@playwright/test/reporter";

export type SummedMetric = "accessibility_violations" | "page_errors";
export type SpeedMetric = "home_ready_ms" | "policies_ready_ms";

export interface Measurement {
  name: SummedMetric | SpeedMetric;
  value: number;
}

export interface FinishedTest {
  project: string;
  passed: boolean;
  measurements: Measurement[];
}

export type BrowserMetrics = Record<
  "journeys_passed" | "journeys_failed" | SummedMetric,
  number
> &
  Partial<Record<SpeedMetric, number>>;

const ANNOTATION = "measurement";

/** Hand a number to the reporter, which runs in another process. */
export function recordMeasurement(
  testInfo: TestInfo,
  measurement: Measurement
): void {
  testInfo.annotations.push({
    type: ANNOTATION,
    description: JSON.stringify(measurement),
  });
}

export function readMeasurements(
  annotations: { type: string; description?: string }[]
): Measurement[] {
  return annotations
    .filter(({ type }) => type === ANNOTATION)
    .map(({ description }) => JSON.parse(description ?? "") as Measurement);
}

/**
 * Playwright calls a skipped test, and one that is marked as failing, "ok". For
 * comparing builds neither has shown that anything works.
 */
export function hasPassed(
  outcome: ReturnType<TestCase["outcome"]>,
  lastStatus: TestResult["status"] | undefined
): boolean {
  return outcome === "expected" && lastStatus === "passed";
}

export function median(values: number[]): number {
  if (values.length === 0) throw new Error("There is no median of nothing.");
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function browserMetrics(tests: FinishedTest[]): BrowserMetrics {
  const journeys = tests.filter(({ project }) => project === "journeys");
  const passed = journeys.filter(journey => journey.passed).length;
  const sum = (name: SummedMetric) =>
    journeys
      .flatMap(({ measurements }) => measurements)
      .filter(measurement => measurement.name === name)
      .reduce((total, { value }) => total + value, 0);

  const metrics: BrowserMetrics = {
    journeys_passed: passed,
    journeys_failed: journeys.length - passed,
    accessibility_violations: sum("accessibility_violations"),
    page_errors: sum("page_errors"),
  };
  const speed = tests
    .filter(({ project }) => project === "speed")
    .flatMap(({ measurements }) => measurements);
  for (const { name, value } of speed) {
    if (name === "home_ready_ms" || name === "policies_ready_ms") {
      metrics[name] = value;
    }
  }
  return metrics;
}
