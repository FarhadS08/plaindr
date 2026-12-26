import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FullConfig, Reporter, Suite } from "@playwright/test/reporter";
import { browserMetrics, hasPassed, readMeasurements } from "./metrics";

/**
 * Writes the numbers that builds are compared on to QUALITY_BROWSER_OUT, also
 * when tests fail. Does nothing without that setting.
 */
export default class QualityReporter implements Reporter {
  private suite: Suite | undefined;

  onBegin(_config: FullConfig, suite: Suite): void {
    this.suite = suite;
  }

  onEnd(): void {
    const path = process.env.QUALITY_BROWSER_OUT;
    const suiteTests = this.suite?.allTests() ?? [];
    // Playwright reports no tests when the website didn't start. A file full
    // of zeros would look like a build without problems, so write none.
    if (!path || suiteTests.length === 0) return;

    const tests = suiteTests.map(test => ({
      project: test.parent.project()?.name ?? "",
      passed: hasPassed(test.outcome(), test.results.at(-1)?.status),
      measurements: readMeasurements(test.results.at(-1)?.annotations ?? []),
    }));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      `${JSON.stringify({ metrics: browserMetrics(tests) }, null, 2)}\n`
    );
  }

  printsToStdio(): boolean {
    return false;
  }
}
