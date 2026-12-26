import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { runGit } from "./git.mjs";
import { describeChange, undoChange } from "./undo.mjs";

let root;
let repo;
const git = (...args) => runGit(repo, args);
const file = name => path.join(repo, name);

async function commit(message, files) {
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(file(name), content);
  }
  await git("add", "-A");
  await git("commit", "-m", message);
  return git("rev-parse", "HEAD");
}

async function mergeBranch(message, files) {
  await git("checkout", "-b", "feature");
  await commit("work on a branch", files);
  await git("checkout", "main");
  await git("merge", "--no-ff", "feature", "-m", message);
  await git("branch", "-D", "feature");
  return git("rev-parse", "HEAD");
}

async function pushAndUndo(before) {
  await git("push", "origin", "main");
  const after = await git("rev-parse", "HEAD");
  const change = await describeChange(repo, before, after);
  assert.equal(change.problem, null);
  return { change, result: await undoChange(repo, change, after) };
}

const remoteTree = () => git("rev-parse", "origin/main^{tree}");

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "live-check-"));
  repo = path.join(root, "work");
  await runGit(root, ["init", "--bare", "-b", "main", "remote.git"]);
  await runGit(root, ["clone", "remote.git", "work"]);
  await git("checkout", "-B", "main");
  await git("config", "user.name", "Test");
  await git("config", "user.email", "test@example.com");
  await git("config", "commit.gpgsign", "false");
  await commit("start", { "a.txt": "1\n" });
  await git("push", "origin", "main");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

test("a single commit is undone with a new commit on top", async () => {
  const before = await git("rev-parse", "HEAD");
  const after = await commit("bad", { "a.txt": "2\n" });
  const { result } = await pushAndUndo(before);
  assert.equal(result.outcome, "undone");
  await git("fetch", "origin");
  assert.equal(await remoteTree(), await git("rev-parse", `${before}^{tree}`));
  assert.equal(await git("rev-parse", "origin/main^"), after);
  assert.equal(await git("rev-parse", "origin/main"), result.sha);
});

test("a merge commit is undone against main's side", async () => {
  const before = await git("rev-parse", "HEAD");
  await mergeBranch("Merge pull request #1", { "b.txt": "new\n" });
  const { change, result } = await pushAndUndo(before);
  assert.equal(change.start, before);
  assert.equal(change.commits.length, 1);
  assert.equal(change.commits[0].isMerge, true);
  assert.equal(result.outcome, "undone");
  assert.equal(await remoteTree(), await git("rev-parse", `${before}^{tree}`));
});

test("several commits in one push are undone together", async () => {
  const before = await git("rev-parse", "HEAD");
  await commit("one", { "a.txt": "2\n" });
  await mergeBranch("Merge pull request #2", { "b.txt": "new\n" });
  await commit("three", { "a.txt": "3\n", "b.txt": "newer\n" });
  const { change, result } = await pushAndUndo(before);
  assert.equal(change.commits.length, 3);
  assert.deepEqual(change.files.toSorted(), ["a.txt", "b.txt"]);
  assert.equal(result.outcome, "undone");
  assert.equal(await remoteTree(), await git("rev-parse", `${before}^{tree}`));
});

test("a conflict changes nothing on main", async () => {
  const before = await git("rev-parse", "HEAD");
  const bad = await commit("bad", { "a.txt": "2\n" });
  const change = await describeChange(repo, before, bad);
  const tip = await commit("builds on it", { "a.txt": "3\n" });
  await git("push", "origin", "main");
  const result = await undoChange(repo, change, tip);
  assert.equal(result.outcome, "conflict");
  assert.equal(
    await git("ls-remote", "origin", "refs/heads/main"),
    `${tip}\trefs/heads/main`
  );
  assert.equal(readFileSync(file("a.txt"), "utf8"), "3\n");
  assert.equal(await git("status", "--porcelain"), "");
});

test("a commit that lands during the undo is never overwritten", async () => {
  const before = await git("rev-parse", "HEAD");
  const bad = await commit("bad", { "a.txt": "2\n" });
  const change = await describeChange(repo, before, bad);
  const newer = await commit("newer", { "c.txt": "x\n" });
  await git("push", "origin", "main");
  const result = await undoChange(repo, change, bad);
  assert.equal(result.outcome, "push-refused");
  await git("fetch", "origin");
  assert.equal(await git("rev-parse", "origin/main"), newer);
});

test("our own undo is recognised as a revert, so it is never undone", async () => {
  const before = await git("rev-parse", "HEAD");
  const bad = await commit("bad", { "a.txt": "2\n" });
  const { change, result } = await pushAndUndo(before);
  assert.equal(change.containsRevert, false);
  const undo = await describeChange(repo, bad, result.sha);
  assert.equal(undo.containsRevert, true);
});

test("a revert merged through a pull request is recognised too", async () => {
  const before = await git("rev-parse", "HEAD");
  const after = await mergeBranch('Merge pull request #3\n\nRevert "bad"', {
    "a.txt": "1b\n",
  });
  assert.equal(
    (await describeChange(repo, before, after)).containsRevert,
    true
  );
});

test("without a known start, only the newest commit is the change", async () => {
  await commit("one", { "a.txt": "2\n" });
  const after = await commit("two", { "a.txt": "3\n" });
  for (const before of ["", "0".repeat(40)]) {
    const change = await describeChange(repo, before, after);
    assert.deepEqual(
      change.commits.map(c => c.sha),
      [after]
    );
  }
});

test("a rewritten main is left to a person", async () => {
  const start = await git("rev-parse", "HEAD");
  const old = await commit("old", { "a.txt": "2\n" });
  await git("reset", "--hard", start);
  const after = await commit("rewritten", { "a.txt": "3\n" });
  const change = await describeChange(repo, old, after);
  assert.match(change.problem, /history/);
});

test("a push where main's old tip is a side branch is left to a person", async () => {
  await git("checkout", "-b", "feature");
  await commit("feature", { "b.txt": "x\n" });
  await git("checkout", "main");
  const before = await commit("main moved", { "a.txt": "2\n" });
  await git("checkout", "feature");
  await git("merge", "--no-ff", "main", "-m", "bring in main");
  const after = await git("rev-parse", "HEAD");
  assert.match((await describeChange(repo, before, after)).problem, /history/);
});

test("a start that is gone from the history is left to a person", async () => {
  const after = await commit("new", { "a.txt": "2\n" });
  const change = await describeChange(repo, "1".repeat(40), after);
  assert.match(change.problem, /history/);
  assert.deepEqual(change.files, ["a.txt"]);
});

test("a moved file counts in both places, whatever its name", async () => {
  const before = await commit("add", { "ä.txt": "some content\n" });
  await git("mv", "ä.txt", "b.txt");
  const after = await commit("move", {});
  const { files } = await describeChange(repo, before, after);
  assert.deepEqual(files.toSorted(), ["b.txt", "ä.txt"]);
});

test("a dry run tries the undo but pushes nothing", async () => {
  const before = await git("rev-parse", "HEAD");
  const bad = await commit("bad", { "a.txt": "2\n" });
  await git("push", "origin", "main");
  const change = await describeChange(repo, before, bad);
  const result = await undoChange(repo, change, bad, { dryRun: true });
  assert.equal(result.outcome, "dry-run");
  assert.equal(await git("rev-parse", "origin/main"), bad);
});
