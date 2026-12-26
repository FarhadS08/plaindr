import { BASELINE_ROUNDS, DEPLOY_LIMITS, LIVE_LIMITS } from "./config.mjs";
import { decide } from "./decide.mjs";
import { deploysAreSettled, summariseDeploys } from "./deploys.mjs";
import { judgeRounds, summariseBaseline } from "./judge.mjs";
import { writeFollowUp, writeIssue } from "./report.mjs";

/**
 * @typedef {object} Deps
 * @property {{ now: () => number, sleep: (ms: number) => Promise<void> }} clock
 * @property {ReturnType<typeof import("./github.mjs").createGitHub>} github
 * @property {(usualCounts?: Record<string, number>) => Promise<import("./probes.mjs").ProbeResult[]>} probe
 * @property {(change: import("./undo.mjs").Change, tip: string) => Promise<import("./undo.mjs").UndoResult>} undo
 * @property {(line: string) => void} log
 *
 * @typedef {"healthy" | "superseded" | "undone" | "needs-person"} Outcome
 */

/** GitHub being down is something to work around, so unreadable means null. */
async function readOrNull(read, log) {
  try {
    return await read();
  } catch (error) {
    log(`GitHub could not be read: ${error.message}`);
    return null;
  }
}

async function readDeploys({ github, log }, sha) {
  const statuses = await readOrNull(() => github.statuses(sha), log);
  return statuses && summariseDeploys(statuses);
}

async function mainEndsWith({ github, log }, sha) {
  const head = await readOrNull(github.mainHead, log);
  return head && head === sha;
}

/** Wait until Railway is done with a commit, or main has moved past it. */
async function waitForDeploys(deps, sha) {
  const { clock, log } = deps;
  const start = clock.now();
  for (;;) {
    const deploys = await readDeploys(deps, sha);
    const elapsed = clock.now() - start;
    log(
      `Deploys after ${Math.round(elapsed / 1000)} s: ${JSON.stringify(deploys)}`
    );
    const isSettled = deploys
      ? deploysAreSettled(deploys, elapsed)
      : elapsed >= DEPLOY_LIMITS.maxWaitMs;
    if (isSettled) return { deploys, superseded: false };
    if ((await mainEndsWith(deps, sha)) === false) {
      return { deploys, superseded: true };
    }
    await clock.sleep(DEPLOY_LIMITS.pollMs);
  }
}

function logRound(log, round) {
  const failures = round.filter(result => !result.ok);
  const text = failures.map(f => `${f.name} ${f.reason}`).join("; ");
  log(`Live check: ${text || "all good"}`);
}

/** Check the live site again and again until the verdict is clear. */
async function watchLiveSite({ clock, probe, log }, usualCounts) {
  const start = clock.now();
  const rounds = [];
  for (;;) {
    rounds.push(await probe(usualCounts));
    logRound(log, rounds.at(-1));
    const verdict = judgeRounds(rounds, clock.now() - start);
    if (verdict.state !== "waiting") return verdict;
    await clock.sleep(LIVE_LIMITS.pollMs);
  }
}

async function examine(deps, { sha, change, baseline }) {
  const { deploys, superseded } = await waitForDeploys(deps, sha);
  if (superseded) return null;
  const live = await watchLiveSite(deps, baseline.counts);
  return decide({
    // Read again: more may have failed since, for example all of Railway.
    deploys: (await readDeploys(deps, sha)) ?? deploys,
    live,
    baseline,
    change,
    mainIsUnchanged: await mainEndsWith(deps, sha),
    startWasHealthy: await readOrNull(
      () => deps.github.wasHealthy(change.start),
      deps.log
    ),
  });
}

async function tellPeople(log, send) {
  try {
    return await send();
  } catch (error) {
    log(`The message could not be left on GitHub: ${error.message}`);
    return null;
  }
}

/**
 * Record how the site does before a change goes live.
 * @param {Deps} deps
 */
export async function recordBaseline(deps, sha) {
  const rounds = [];
  for (let i = 0; i < BASELINE_ROUNDS.count; i++) {
    if (i > 0) await deps.clock.sleep(BASELINE_ROUNDS.pauseMs);
    const round = await deps.probe();
    rounds.push(round);
    logRound(deps.log, round);
    if (round.every(result => result.ok)) break;
  }
  // Read last: a deploy that finished during the rounds must count as live.
  return summariseBaseline(rounds, await readDeploys(deps, sha));
}

/**
 * Check the live site after a push to main and undo the push if it broke it.
 * @param {Deps} deps
 * @returns {Promise<Outcome>}
 */
export async function runLiveCheck(deps, { sha, change, baseline, runUrl }) {
  const { github, log } = deps;
  const decision = await examine(deps, { sha, change, baseline });
  if (!decision) {
    log(
      "A newer commit is on main. This change was not checked, so the check of the newer one will report problems but undo nothing."
    );
    return "superseded";
  }
  log(`Decision: ${JSON.stringify(decision)}`);
  if (decision.action === "none") {
    await tellPeople(log, () => github.markHealthy(sha, runUrl));
    return "healthy";
  }

  const undoResult =
    decision.action === "revert" ? await deps.undo(change, sha) : null;
  const { title, body } = writeIssue({
    sha,
    change,
    decision,
    undoResult,
    runUrl,
  });
  const issue = await tellPeople(log, () => github.openIssue(title, body));
  if (undoResult?.outcome !== "undone") return "needs-person";

  // The undo is a push like any other, but it must never be undone itself.
  const after = await examine(deps, {
    sha: undoResult.sha,
    change: { ...change, containsRevert: true },
    baseline,
  });
  if (!after) return "superseded";
  log(`After the undo: ${JSON.stringify(after)}`);
  if (issue !== null) {
    await tellPeople(log, () => github.comment(issue, writeFollowUp(after)));
  }
  if (after.action !== "none") return "needs-person";
  await tellPeople(log, () => github.markHealthy(undoResult.sha, runUrl));
  return "undone";
}
