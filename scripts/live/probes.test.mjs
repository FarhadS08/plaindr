import assert from "node:assert/strict";
import { test } from "node:test";
import { websiteUrl, backendUrl } from "./config.mjs";
import { probeAll } from "./probes.mjs";

const page = `<div id="root"></div>
<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet" />
<script type="module" crossorigin src="/assets/index-a.js"></script>
<link rel="stylesheet" crossorigin href="/assets/index-b.css">`;

const json = value => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(value),
});
const text = (contentType, body) => ({ status: 200, contentType, body });
const rows = count =>
  Array.from({ length: count }, (_, i) => ({
    id: `id-${i}`,
    name: `n${i}`,
    title: `t${i}`,
    source_url: "https://example.com",
  }));

const healthySite = () => ({
  [websiteUrl]: text("text/html; charset=UTF-8", page),
  [`${websiteUrl}assets/index-a.js`]: text("application/javascript", "x"),
  [`${websiteUrl}assets/index-b.css`]: text("text/css", "x"),
  [`${backendUrl}/health`]: json({ status: "ok" }),
  [`${backendUrl}/api/voice/health`]: json({ status: "ok" }),
  [`${backendUrl}/api/companies`]: json(rows(130)),
  [`${backendUrl}/api/policies`]: json(rows(463)),
  [`${backendUrl}/api/diffs/recent`]: json(rows(20)),
});

const probe = async (overrides = {}, usualCounts = {}) => {
  const site = { ...healthySite(), ...overrides };
  const results = await probeAll(async url => site[url], usualCounts);
  return Object.fromEntries(results.map(result => [result.name, result]));
};

test("a healthy site passes every check and reports its list sizes", async () => {
  const results = await probe();
  assert.deepEqual(
    Object.values(results).filter(r => !r.ok),
    []
  );
  assert.equal(results["Policy list"].count, 463);
  assert.equal(Object.keys(results).length, 6);
});

test("the server answers a missing asset with the page itself: that is a failure", async () => {
  const results = await probe({
    [`${websiteUrl}assets/index-a.js`]: text("text/html", page),
  });
  assert.equal(results.Website.ok, false);
  assert.equal(results.Website.cause, "app");
  assert.match(results.Website.reason, /script/);
});

test("a page without its scripts is a failure", async () => {
  const results = await probe({ [websiteUrl]: text("text/html", "<html>") });
  assert.equal(results.Website.ok, false);
});

test("an empty list, a wrong shape and unreadable data are failures", async () => {
  const bad = [[], [{ hello: 1 }], { detail: "secret" }];
  for (const value of bad) {
    const result = (
      await probe({ [`${backendUrl}/api/policies`]: json(value) })
    )["Policy list"];
    assert.equal(result.ok, false);
    assert.doesNotMatch(result.reason, /secret|hello/);
  }
  const broken = text("application/json", "<secret");
  const result = (await probe({ [`${backendUrl}/health`]: broken }))[
    "Backend health"
  ];
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.reason, /secret/);
});

test("a single odd entry in a long list is not a failure", async () => {
  const list = [...rows(400), { id: "no-title" }];
  const results = await probe({ [`${backendUrl}/api/policies`]: json(list) });
  assert.equal(results["Policy list"].ok, true);
});

test("losing more than half of the usual entries is a failure", async () => {
  const usual = { "Policy list": 463 };
  const few = { [`${backendUrl}/api/policies`]: json(rows(200)) };
  const most = { [`${backendUrl}/api/policies`]: json(rows(400)) };
  assert.equal((await probe(few, usual))["Policy list"].ok, false);
  assert.equal((await probe(most, usual))["Policy list"].ok, true);
});

test("errors are sorted into ours and not ours", async () => {
  const causeOf = async response =>
    (await probe({ [`${backendUrl}/health`]: response }))["Backend health"]
      .cause;
  assert.equal(await causeOf({ status: 502, body: "" }), "app");
  assert.equal(await causeOf({ error: "TimeoutError" }), "app");
  assert.equal(await causeOf({ error: "ENOTFOUND" }), "outside");
  assert.equal(await causeOf({ error: "ECONNREFUSED" }), "outside");
  assert.equal(await causeOf({ error: "ETIMEDOUT" }), "outside");
  assert.equal(await causeOf({ error: "CERT_HAS_EXPIRED" }), "outside");
  assert.equal(
    await causeOf({ status: 404, unknownToRailway: true, body: "" }),
    "outside"
  );
});
