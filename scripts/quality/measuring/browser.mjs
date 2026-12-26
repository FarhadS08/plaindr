import { readFileSync } from "node:fs";

import { checkMetrics } from "../measurement.mjs";

/** The browser suite measures itself; this only takes over its numbers. */
export async function readBrowserMetrics(file) {
  const metrics = checkMetrics(
    JSON.parse(readFileSync(file, "utf8")).metrics,
    file
  );
  // The suite writes its file even when the website never started. Its zeros
  // then mean "not looked at", not "no problems".
  if (!metrics.journeys_passed) {
    throw new Error("the browser suite finished no journey");
  }
  return metrics;
}
