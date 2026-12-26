import assert from "node:assert/strict";
import { test } from "node:test";
import { DEPLOY_LIMITS } from "./config.mjs";
import { deploysAreSettled, summariseDeploys } from "./deploys.mjs";

const status = (service, state, created_at) => ({
  context: `AI Policy Whisperer - ${service}`,
  state,
  created_at,
});

test("the newest status of each service counts, whatever the order", () => {
  const deploys = summariseDeploys([
    status("plaindr-backend", "success", "2026-12-24T11:32:38Z"),
    status("plaindr-backend", "pending", "2026-12-24T11:31:27Z"),
    status("ai-policy-whisperer", "pending", "2026-12-24T11:31:27Z"),
    status("ai-policy-whisperer", "error", "2026-12-24T11:33:00Z"),
  ]);
  assert.deepEqual(deploys, {
    website: "failed",
    backend: "succeeded",
    weeklyJob: "none",
  });
});

test("statuses from other apps are ignored", () => {
  const other = { context: "Vercel", state: "failure", created_at: "2026" };
  assert.deepEqual(summariseDeploys([other]), {
    website: "none",
    backend: "none",
    weeklyJob: "none",
  });
});

test("waiting goes on while a service is deploying", () => {
  const deploys = {
    website: "succeeded",
    backend: "pending",
    weeklyJob: "succeeded",
  };
  assert.equal(deploysAreSettled(deploys, 60_000), false);
  assert.equal(deploysAreSettled(deploys, DEPLOY_LIMITS.maxWaitMs), true);
});

test("a failed deploy doesn't end the wait for the others", () => {
  const deploys = {
    website: "failed",
    backend: "pending",
    weeklyJob: "succeeded",
  };
  assert.equal(deploysAreSettled(deploys, 60_000), false);
  assert.equal(
    deploysAreSettled({ ...deploys, backend: "failed" }, 60_000),
    true
  );
});

test("a service that never reports is only waited for briefly", () => {
  const deploys = {
    website: "succeeded",
    backend: "none",
    weeklyJob: "succeeded",
  };
  assert.equal(deploysAreSettled(deploys, 0), false);
  assert.equal(
    deploysAreSettled(deploys, DEPLOY_LIMITS.waitForFirstStatusMs),
    true
  );
});
