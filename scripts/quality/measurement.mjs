/**
 * The file one build's numbers are kept in:
 * { "sha": string, "metrics": { name: number }, "unavailable": { name: reason } }
 *
 * `unavailable` is optional. It carries why a number is absent, so that a
 * failed measurement is never mistaken for a zero.
 */

import { readFileSync, writeFileSync } from "node:fs";

export function parseMeasurement(text, source) {
  const { sha, metrics, unavailable = {} } = JSON.parse(text);
  return { sha, metrics: checkMetrics(metrics, source), unavailable };
}

export function checkMetrics(metrics, source) {
  if (metrics === null || typeof metrics !== "object") {
    throw new Error(`${source}: "metrics" is missing`);
  }
  for (const [name, value] of Object.entries(metrics)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`${source}: ${name} is not a number of 0 or more`);
    }
  }
  return metrics;
}

export function readMeasurement(paths) {
  return mergeMeasurements(
    paths.map(path => parseMeasurement(readFileSync(path, "utf8"), path))
  );
}

export function writeMeasurement(path, measurement) {
  writeFileSync(path, `${JSON.stringify(measurement, null, 2)}\n`);
}

/** Joins the files that parallel jobs wrote about one build. */
export function mergeMeasurements(parts) {
  const [{ sha }] = parts;
  const merged = { sha, metrics: {}, unavailable: {} };
  for (const part of parts) {
    if (part.sha !== sha) {
      throw new Error(`Measurements of different commits: ${sha}, ${part.sha}`);
    }
    for (const [name, value] of Object.entries(part.metrics)) {
      if (name in merged.metrics) throw new Error(`${name} was measured twice`);
      merged.metrics[name] = value;
    }
    Object.assign(merged.unavailable, part.unavailable);
  }
  return merged;
}
