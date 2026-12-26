import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runGit } from "./git.mjs";

/**
 * @typedef {object} Change What one push added to main.
 * @property {string} start Main before the change.
 * @property {{ sha: string, isMerge: boolean }[]} commits Newest first.
 * @property {string[]} files
 * @property {boolean} containsRevert
 * @property {string | null} problem Why it can't be undone automatically.
 *
 * @typedef {{ outcome: "undone", sha: string } | { outcome: "conflict" | "push-refused" | "dry-run" }} UndoResult
 */

const REVERT_MESSAGE = /^\s*(Revert "|This reverts commit )/m;
const NO_COMMIT = /^0*$/;
const BOT = {
  name: "github-actions[bot]",
  email: "41898282+github-actions[bot]@users.noreply.github.com",
};

const lines = output => output.split("\n").filter(Boolean);

async function hasCommit(repo, sha) {
  if (NO_COMMIT.test(sha)) return false;
  return runGit(repo, ["cat-file", "-e", `${sha}^{commit}`]).then(
    () => true,
    () => false
  );
}

async function changedFiles(repo, from, to) {
  // A moved file has to count in both places, so git must not pair them up.
  const args = ["diff", "--name-only", "--no-renames", "-z", from, to];
  return (await runGit(repo, args)).split("\0").filter(Boolean);
}

/**
 * @param {string} before main before the push; empty when not known.
 * @returns {Promise<Change>}
 */
export async function describeChange(repo, before, after) {
  const git = (...args) => runGit(repo, args);
  const startIsKnown = await hasCommit(repo, before);
  const start = startIsKnown ? before : await git("rev-parse", `${after}^1`);
  const history = lines(
    await git("rev-list", "--first-parent", "--parents", `${start}..${after}`)
  ).map(line => line.split(" "));
  const commits = history.map(([sha, ...parents]) => ({
    sha,
    isMerge: parents.length > 1,
  }));
  const messages = await git("log", "--format=%B", `${start}..${after}`);
  // Each commit is undone against its first parent, so these steps must lead
  // back to where main was. After a rewrite or an unusual merge they don't.
  const leadsBack =
    history.at(-1)?.[1] === start && (startIsKnown || NO_COMMIT.test(before));
  return {
    start,
    commits,
    files: await changedFiles(repo, start, after),
    containsRevert: REVERT_MESSAGE.test(messages),
    problem: leadsBack
      ? null
      : "Main's history doesn't lead straight back to where it was before.",
  };
}

async function commitUndo(directory, commits) {
  const git = (...args) => runGit(directory, args);
  try {
    for (const { sha, isMerge } of commits) {
      const side = isMerge ? ["-m", "1"] : [];
      await git("revert", "--no-commit", ...side, sha);
    }
  } catch {
    return null;
  }
  const message = [
    "Revert the change that broke the live site",
    commits.map(({ sha }) => `This reverts commit ${sha}.`).join("\n"),
  ].join("\n\n");
  await git(
    ...["-c", `user.name=${BOT.name}`, "-c", `user.email=${BOT.email}`],
    ...["commit", "--allow-empty", "-m", message]
  );
  return git("rev-parse", "HEAD");
}

/**
 * Undo a change with one new commit on top of `tip` and push it to main.
 * A plain push is refused if main has moved on, so nothing is overwritten.
 * @param {Change} change
 * @returns {Promise<UndoResult>}
 */
export async function undoChange(repo, change, tip, { dryRun = false } = {}) {
  const parent = await mkdtemp(path.join(tmpdir(), "undo-"));
  const directory = path.join(parent, "main");
  await runGit(repo, ["worktree", "add", "--detach", directory, tip]);
  try {
    const sha = await commitUndo(directory, change.commits);
    if (!sha) return { outcome: "conflict" };
    if (dryRun) return { outcome: "dry-run" };
    try {
      await runGit(repo, ["push", "origin", `${sha}:refs/heads/main`]);
    } catch {
      return { outcome: "push-refused" };
    }
    return { outcome: "undone", sha };
  } finally {
    await runGit(repo, ["worktree", "remove", "--force", directory]);
    await rm(parent, { recursive: true, force: true });
  }
}
