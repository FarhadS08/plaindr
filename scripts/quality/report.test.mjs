import assert from "node:assert/strict";
import { it } from "node:test";

import { renderReport } from "./report.mjs";

const row = {
  name: "home_ready_ms",
  label: "Home page ready",
  unit: "ms",
  before: 900,
  after: 2000,
  status: "worse",
};

it("shows before, after and the reason in a table", () => {
  const report = renderReport({
    passed: false,
    problems: ["Home page ready got worse"],
    results: [row],
    removedTests: null,
  });
  assert.match(report, /^## Not better than before/);
  assert.match(
    report,
    /\| Home page ready \| 900 ms \| 2000 ms \| \+1100 ms \|/
  );
  assert.match(report, /- Home page ready got worse/);
});

it("keeps text written by the author from changing the page", () => {
  const report = renderReport({
    passed: true,
    problems: [],
    results: [{ ...row, status: "same", after: 900 }],
    removedTests: { count: 1, reason: "<img src=x> | [link](http://x)" },
  });
  assert.doesNotMatch(report, /<img|\[link\]/);
});
