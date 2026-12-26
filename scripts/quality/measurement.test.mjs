import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mergeMeasurements, parseMeasurement } from "./measurement.mjs";

describe("parseMeasurement", () => {
  it("reads the metrics", () => {
    const text = '{"sha":"a","metrics":{"type_errors":0}}';
    assert.deepEqual(parseMeasurement(text, "f"), {
      sha: "a",
      metrics: { type_errors: 0 },
      unavailable: {},
    });
  });

  for (const value of ['"0"', "null", "-1", "[]"]) {
    it(`refuses ${value} as a number`, () => {
      const text = `{"sha":"a","metrics":{"type_errors":${value}}}`;
      assert.throws(() => parseMeasurement(text, "f"), /f: type_errors/);
    });
  }

  it("refuses a file without metrics", () => {
    assert.throws(() => parseMeasurement('{"sha":"a"}', "f"), /metrics/);
  });
});

describe("mergeMeasurements", () => {
  const part = (sha, metrics) => ({ sha, metrics, unavailable: {} });

  it("joins the parts of one build", () => {
    const merged = mergeMeasurements([
      part("a", { x: 1 }),
      part("a", { y: 2 }),
    ]);
    assert.deepEqual(merged.metrics, { x: 1, y: 2 });
  });

  it("refuses parts of different builds", () => {
    assert.throws(
      () => mergeMeasurements([part("a", {}), part("b", {})]),
      /different commits/
    );
  });

  it("refuses two values for one metric", () => {
    assert.throws(
      () => mergeMeasurements([part("a", { x: 1 }), part("a", { x: 2 })]),
      /measured twice/
    );
  });
});
