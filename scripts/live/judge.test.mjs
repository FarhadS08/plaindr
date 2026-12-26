import assert from "node:assert/strict";
import { test } from "node:test";
import { LIVE_LIMITS } from "./config.mjs";
import { judgeRounds, summariseBaseline } from "./judge.mjs";

const good = name => ({ name, service: "backend", ok: true, count: 5 });
const bad = name => ({
  name,
  service: "backend",
  ok: false,
  cause: "app",
  reason: "answered with status 500",
});
const { graceMs, maxWaitMs } = LIVE_LIMITS;
const times = (count, round) => Array.from({ length: count }, () => round);

test("three good rounds in a row are healthy", () => {
  assert.equal(judgeRounds(times(2, [good("a")]), 0).state, "waiting");
  assert.equal(judgeRounds(times(3, [good("a")]), 0).state, "healthy");
});

test("failures while the backend is still loading are not broken", () => {
  assert.equal(judgeRounds(times(9, [bad("a")]), graceMs - 1).state, "waiting");
});

test("one blip after the grace time is not broken", () => {
  const rounds = [[good("a")], [good("a")], [bad("a")]];
  assert.equal(judgeRounds(rounds, graceMs + 1).state, "waiting");
});

test("four failed rounds in a row after the grace time are broken", () => {
  const verdict = judgeRounds(times(4, [bad("a"), good("b")]), graceMs);
  assert.equal(verdict.state, "broken");
  assert.deepEqual(
    verdict.failures.map(f => f.name),
    ["a"]
  );
});

test("different checks failing in turn are unstable, not broken", () => {
  const rounds = [
    [bad("a"), good("b")],
    [good("a"), bad("b")],
    [bad("a"), good("b")],
    [good("a"), bad("b")],
  ];
  assert.equal(judgeRounds(rounds, graceMs).state, "waiting");
  const verdict = judgeRounds(rounds, maxWaitMs);
  assert.equal(verdict.state, "unstable");
  assert.deepEqual(verdict.failures.map(f => f.name).toSorted(), ["a", "b"]);
});

test("before the change: one good answer is enough to count as working", () => {
  const baseline = summariseBaseline([[bad("a")], [good("a")]], {
    backend: "pending",
  });
  assert.deepEqual(baseline, { health: { a: "working" }, counts: { a: 5 } });
});

test("before the change: only failures count as failing", () => {
  const baseline = summariseBaseline(times(3, [bad("a")]), {
    backend: "none",
  });
  assert.equal(baseline.health.a, "failing");
});

test("before the change: unknown once the new version is already live", () => {
  const rounds = times(3, [bad("a")]);
  const baseline = summariseBaseline(rounds, { backend: "succeeded" });
  assert.deepEqual(baseline, { health: { a: "unknown" }, counts: {} });
});

test("before the change: unknown when nobody knows which version answered", () => {
  const baseline = summariseBaseline([[good("a")]], null);
  assert.equal(baseline.health.a, "unknown");
});
