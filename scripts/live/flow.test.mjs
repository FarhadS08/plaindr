import assert from "node:assert/strict";
import { test } from "node:test";
import { recordBaseline, runLiveCheck } from "./flow.mjs";

const OLD = "a".repeat(40);
const BAD = "b".repeat(40);
const UNDO = "c".repeat(40);
const NEWER = "d".repeat(40);
const MINUTE = 60_000;

const status = (service, state) => ({
  context: `AI Policy Whisperer - ${service}`,
  state,
  created_at: "2026-12-26T10:00:00Z",
});
const allDeployed = ["ai-policy-whisperer", "plaindr-backend", "plaindr"].map(
  service => status(service, "success")
);
const policies = ok => [
  ok
    ? { name: "Policy list", service: "backend", ok, count: 463 }
    : {
        name: "Policy list",
        service: "backend",
        ok,
        cause: "app",
        reason: "answered with status 500",
      },
];
const goodChange = {
  start: OLD,
  commits: [{ sha: BAD, isMerge: true }],
  files: ["backend/src/a.py"],
  containsRevert: false,
  problem: null,
};

/** A pretend production: `siteWorks` gets the minutes passed and main's tip. */
function world({
  siteWorks = () => true,
  statuses = () => allDeployed,
  main = () => BAD,
  change = goodChange,
  baseline = { health: { "Policy list": "working" }, counts: {} },
  undoOutcome = "undone",
  healthyCommits = [OLD],
} = {}) {
  let now = 0;
  let tip = null;
  const record = { issues: [], comments: [], undone: 0, healthy: [] };
  const minutes = () => now / MINUTE;
  const deps = {
    clock: { now: () => now, sleep: async ms => void (now += ms) },
    log: () => {},
    probe: async () => policies(siteWorks(minutes(), tip ?? BAD)),
    github: {
      statuses: async () => statuses(minutes()),
      mainHead: async () => tip ?? main(minutes()),
      openIssue: async (title, body) => {
        record.issues.push({ title, body });
        return 7;
      },
      wasHealthy: async sha => healthyCommits.includes(sha),
      markHealthy: async sha => void record.healthy.push(sha),
      comment: async (issue, body) => void record.comments.push(body),
    },
    undo: async () => {
      record.undone += 1;
      if (undoOutcome === "undone") tip = UNDO;
      return { outcome: undoOutcome, sha: UNDO };
    },
  };
  const run = () =>
    runLiveCheck(deps, { sha: BAD, change, baseline, runUrl: "https://run" });
  return { deps, record, run, minutes };
}

test("healthy: nothing is undone and no issue is opened", async () => {
  const { run, record } = world();
  assert.equal(await run(), "healthy");
  assert.deepEqual(record, {
    issues: [],
    comments: [],
    undone: 0,
    healthy: [BAD],
  });
});

test("slow start: three minutes of loading is healthy in the end", async () => {
  const { run, record } = world({ siteWorks: minute => minute > 3 });
  assert.equal(await run(), "healthy");
  assert.equal(record.undone, 0);
});

test("blip: one bad round is forgiven", async () => {
  let round = 0;
  const { run, record } = world({ siteWorks: () => ++round !== 2 });
  assert.equal(await run(), "healthy");
  assert.equal(record.undone, 0);
});

test("broken: the change is undone and the issue says the site is back", async () => {
  const { run, record } = world({ siteWorks: (_, tip) => tip === UNDO });
  assert.equal(await run(), "undone");
  assert.equal(record.undone, 1);
  assert.equal(record.issues.length, 1);
  assert.match(record.issues[0].body, /Policy list answered with status 500/);
  assert.match(record.comments[0], /works again/);
  assert.deepEqual(record.healthy, [UNDO]);
});

test("still broken after the undo: a person is asked, nothing more is undone", async () => {
  const { run, record } = world({ siteWorks: () => false });
  assert.equal(await run(), "needs-person");
  assert.equal(record.undone, 1);
  assert.match(record.comments[0], /needs a person/);
});

for (const [name, options, expected] of [
  [
    "already broken before",
    { baseline: { health: { "Policy list": "failing" }, counts: {} } },
    /already failing before/,
  ],
  [
    "outage that began before a late run",
    { baseline: { health: { "Policy list": "unknown" }, counts: {} } },
    /not known how/,
  ],
  [
    "an earlier merge was never checked",
    { healthyCommits: [] },
    /earlier change/,
  ],
  [
    "revert loop",
    { change: { ...goodChange, containsRevert: true } },
    /itself a revert/,
  ],
]) {
  test(`${name}: an issue is opened and nothing is undone`, async () => {
    const { run, record } = world({ siteWorks: () => false, ...options });
    assert.equal(await run(), "needs-person");
    assert.equal(record.undone, 0);
    assert.match(record.issues[0].body, expected);
  });
}

for (const undoOutcome of ["conflict", "push-refused"]) {
  test(`${undoOutcome}: the issue says it needs a person`, async () => {
    const { run, record } = world({ siteWorks: () => false, undoOutcome });
    assert.equal(await run(), "needs-person");
    assert.match(record.issues[0].body, /needs a person/);
  });
}

test("newer commit while deploying: nothing is claimed about this one", async () => {
  const { run, record } = world({
    statuses: () => [status("plaindr-backend", "pending")],
    main: minute => (minute < 1 ? BAD : NEWER),
  });
  assert.equal(await run(), "superseded");
  assert.deepEqual(record, {
    issues: [],
    comments: [],
    undone: 0,
    healthy: [],
  });
});

test("newer commit while the site is failing: nothing is undone", async () => {
  const { run, record } = world({
    siteWorks: () => false,
    main: minute => (minute < 1 ? BAD : NEWER),
  });
  assert.equal(await run(), "needs-person");
  assert.equal(record.undone, 0);
  assert.match(record.issues[0].body, /newer commit/);
});

test("GitHub down: a broken site is reported in the log, never undone", async () => {
  const world_ = world({ siteWorks: () => false });
  const down = async () => {
    throw new Error("down");
  };
  world_.deps.github = {
    statuses: down,
    mainHead: down,
    openIssue: down,
    comment: down,
    wasHealthy: down,
    markHealthy: down,
  };
  assert.equal(await world_.run(), "needs-person");
  assert.equal(world_.record.undone, 0);
});

test("dry run: the issue is written but no new version is waited for", async () => {
  const { run, record, minutes } = world({
    siteWorks: () => false,
    undoOutcome: "dry-run",
  });
  assert.equal(await run(), "needs-person");
  assert.ok(minutes() < 10);
  assert.equal(record.comments.length, 0);
});

test("the issue warns about database changes", async () => {
  const files = ["backend/a.py", "supabase/migrations/016_x.sql"];
  const { run, record } = world({
    siteWorks: (_, tip) => tip === UNDO,
    change: { ...goodChange, files },
  });
  await run();
  assert.match(record.issues[0].body, /database/i);
});

test("baseline: the first good round is enough", async () => {
  const { deps, minutes } = world({
    statuses: () => [status("plaindr-backend", "pending")],
  });
  const baseline = await recordBaseline(deps, BAD);
  assert.deepEqual(baseline, {
    health: { "Policy list": "working" },
    counts: { "Policy list": 463 },
  });
  assert.equal(minutes(), 0);
});

test("baseline: too late when the new version is already live", async () => {
  const baseline = await recordBaseline(world().deps, BAD);
  assert.equal(baseline.health["Policy list"], "unknown");
});

const RAILWAY = {
  website: "ai-policy-whisperer",
  backend: "plaindr-backend",
  weeklyJob: "plaindr",
};
const deploys = states =>
  Object.entries(states).map(([service, state]) =>
    status(RAILWAY[service], state)
  );

test("one service failing to deploy before another: Railway is to blame", async () => {
  const { run, record } = world({
    siteWorks: minute => minute < 1,
    statuses: minute =>
      deploys({
        website: "success",
        weeklyJob: minute < 2 ? "pending" : "success",
        backend: "failure",
        ...(minute >= 2 && { website: "failure" }),
      }),
  });
  assert.equal(await run(), "needs-person");
  assert.equal(record.undone, 0);
});

test("a deploy state that changes during the checks still counts", async () => {
  const { run, record } = world({
    siteWorks: () => false,
    statuses: minute =>
      minute < 3
        ? allDeployed
        : deploys({
            website: "failure",
            backend: "success",
            weeklyJob: "success",
          }),
  });
  assert.equal(await run(), "needs-person");
  assert.equal(record.undone, 0);
});

test("a build that fails while the site works: an issue, no undo", async () => {
  const { run, record } = world({
    statuses: () =>
      deploys({ website: "success", backend: "failure", weeklyJob: "success" }),
  });
  assert.equal(await run(), "needs-person");
  assert.equal(record.undone, 0);
  assert.equal(record.issues.length, 1);
  assert.deepEqual(record.healthy, []);
});

test("Railway never reports the deploy: not called healthy", async () => {
  const { run, record } = world({ statuses: () => [] });
  assert.equal(await run(), "needs-person");
  assert.deepEqual(record.healthy, []);
});
