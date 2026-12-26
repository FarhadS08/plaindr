import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, servicesChangedBy } from "./decide.mjs";

const allDeployed = {
  website: "succeeded",
  backend: "succeeded",
  weeklyJob: "succeeded",
};
const failure = (overrides = {}) => ({
  name: "Policy list",
  service: "backend",
  ok: false,
  cause: "app",
  reason: "answered with status 500",
  ...overrides,
});
const broken = (...failures) => ({ state: "broken", failures });
const facts = (overrides = {}) => ({
  deploys: allDeployed,
  live: { state: "healthy", failures: [] },
  baseline: { health: { "Policy list": "working" }, counts: {} },
  change: {
    commits: [{ sha: "a", isMerge: true }],
    files: ["backend/src/a.py"],
    containsRevert: false,
    problem: null,
  },
  mainIsUnchanged: true,
  startWasHealthy: true,
  ...overrides,
});
const actionFor = overrides => decide(facts(overrides)).action;

test("a healthy site needs nothing", () => {
  assert.equal(actionFor({}), "none");
});

test("a change that broke the site is undone", () => {
  assert.equal(actionFor({ live: broken(failure()) }), "revert");
});

test("a failed deploy is reported, because the old version still runs", () => {
  const deploys = { ...allDeployed, backend: "failed" };
  const decision = decide(facts({ deploys }));
  assert.equal(decision.action, "report");
  assert.match(decision.why.join(), /old version/);
});

test("a failed deploy that takes the site down is undone", () => {
  const deploys = { ...allDeployed, backend: "failed" };
  assert.equal(actionFor({ deploys, live: broken(failure()) }), "revert");
});

test("a healthy site proves nothing while the new version isn't confirmed", () => {
  const unconfirmed = [null, { ...allDeployed, backend: "none" }];
  for (const deploys of unconfirmed) {
    assert.equal(actionFor({ deploys }), "report");
    const change = { ...facts().change, files: ["docs/a.md"] };
    assert.equal(actionFor({ deploys, change }), "none");
  }
});

test("nothing is undone when the change can't be the cause", async t => {
  const live = broken(failure());
  const change = facts().change;
  const cases = {
    "failing before": {
      live,
      baseline: { health: { "Policy list": "failing" }, counts: {} },
    },
    "network trouble": { live: broken(failure({ cause: "outside" })) },
    "service not touched": {
      live,
      change: { ...change, files: ["client/src/a.tsx", "docs/a.md"] },
    },
    "new version not live": {
      live,
      deploys: { ...allDeployed, backend: "pending" },
    },
    "deploy state unknown": { live, deploys: null },
    "weekly job failed": { deploys: { ...allDeployed, weeklyJob: "failed" } },
    unstable: { live: { state: "unstable", failures: [failure()] } },
    "unknown how it was before": {
      live,
      baseline: { health: { "Policy list": "unknown" }, counts: {} },
    },
    "no record from before": { live, baseline: { health: {}, counts: {} } },
    "untouched service also fails to deploy": {
      live,
      deploys: { ...allDeployed, backend: "failed", website: "failed" },
    },
  };
  for (const [name, overrides] of Object.entries(cases)) {
    await t.test(name, () => {
      const decision = decide(facts(overrides));
      assert.equal(decision.action, "report");
      assert.ok(decision.why.length > 0);
    });
  }
});

test("a bad change is left to a person when undoing it is not safe", async t => {
  const live = broken(failure());
  const change = facts().change;
  const cases = {
    "newer commit on main": { live, mainIsUnchanged: false },
    "main can't be read": { live, mainIsUnchanged: null },
    "already a revert": { live, change: { ...change, containsRevert: true } },
    "main before was never healthy": { live, startWasHealthy: false },
    "state of main before can't be read": { live, startWasHealthy: null },
    "odd history": { live, change: { ...change, problem: "rewritten" } },
  };
  for (const [name, overrides] of Object.entries(cases)) {
    await t.test(name, () => assert.equal(actionFor(overrides), "report"));
  }
});

test("one failure that is ours is enough, next to one that isn't", () => {
  const live = broken(
    failure({ name: "Website", service: "website", cause: "outside" }),
    failure()
  );
  assert.equal(actionFor({ live }), "revert");
});

test("files are matched to the service they are deployed in", () => {
  assert.deepEqual(servicesChangedBy(["backend/a.py"]), ["backend"]);
  assert.deepEqual(servicesChangedBy(["package.json"]), ["website"]);
  assert.deepEqual(
    servicesChangedBy(["docs/a.md", ".github/workflows/a.yml", "scripts/a.sh"]),
    []
  );
  const neverDeployed = [
    "e2e/journeys/chat.spec.ts",
    "playwright.config.ts",
    "vitest.config.ts",
    "server/tags.test.ts",
    "client/src/a.test.tsx",
    "backend/tests/test_a.py",
    "backend/README.md",
  ];
  assert.deepEqual(servicesChangedBy(neverDeployed), []);
  assert.deepEqual(servicesChangedBy(["backend/src/prompts/a.md"]), [
    "backend",
  ]);
  assert.deepEqual(servicesChangedBy(["supabase/migrations/1.sql"]), [
    "website",
    "backend",
  ]);
});
