import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { findRemovedTests } from "./removed-tests.mjs";

describe("findRemovedTests", () => {
  it("finds nothing in ordinary messages", () => {
    assert.equal(
      findRemovedTests("fix: a bug\n\nNo Tests-removed: 3 here"),
      null
    );
  });

  it("finds the line in any paragraph, not only in the last one", () => {
    const message =
      "refactor: drop it\n\nTests-removed: 26 dead code\n\nCo-Authored-By: A <a@b.c>\n";
    assert.deepEqual(findRemovedTests(message), {
      count: 26,
      reason: "dead code",
    });
  });

  it("lets a newer commit correct an older one", () => {
    const newestFirst =
      "Tests-removed: 5 both\n\nTests-removed: 9 wrong count\n";
    assert.equal(findRemovedTests(newestFirst).count, 5);
  });

  for (const value of ["3", "some tests", "-3 because", "1e9 because"]) {
    it(`refuses "${value}"`, () => {
      assert.throws(
        () => findRemovedTests(`Tests-removed: ${value}`),
        /how many/
      );
    });
  }
});
