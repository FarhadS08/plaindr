import assert from "node:assert/strict";
import { test } from "node:test";
import { createGitHub } from "./github.mjs";

const clock = { sleep: async () => {} };
const answer = (status, value) =>
  new Response(JSON.stringify(value), { status });

function setUp(answers, options = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return answers.shift();
  };
  const github = createGitHub({
    repository: "o/r",
    token: "t",
    clock,
    fetch,
    log: () => {},
    ...options,
  });
  return { github, calls };
}

test("reading is tried again after a server error", async () => {
  const { github, calls } = setUp([
    answer(502, {}),
    answer(200, { object: { sha: "abc" } }),
  ]);
  assert.equal(await github.mainHead(), "abc");
  assert.equal(calls.length, 2);
});

test("opening an issue is never sent twice", async () => {
  const { github, calls } = setUp([answer(502, {}), answer(201, {})]);
  await assert.rejects(github.openIssue("title", "body"));
  assert.equal(calls.length, 1);
});

test("a dry run reads but never writes", async () => {
  const { github, calls } = setUp([answer(200, [])], { dryRun: true });
  await github.statuses("abc");
  await github.openIssue("title", "body");
  await github.comment(1, "body");
  await github.markHealthy("abc", "https://run");
  assert.deepEqual(
    calls.map(call => call.init.method),
    ["GET"]
  );
});

test("a commit that passed is marked, and recognised later", async () => {
  const { github, calls } = setUp([answer(201, {})]);
  await github.markHealthy("abc", "https://run");
  const sent = JSON.parse(calls[0].init.body);
  assert.match(calls[0].url, /\/statuses\/abc$/);

  const wasHealthy = async statuses =>
    setUp([answer(200, statuses)]).github.wasHealthy("abc");
  assert.equal(await wasHealthy([sent]), true);
  assert.equal(await wasHealthy([{ ...sent, context: "Vercel" }]), false);
  assert.equal(await wasHealthy([]), false);
});
