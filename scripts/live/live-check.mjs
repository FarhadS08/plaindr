/**
 * Checks the live site after a push to main. See .github/workflows/live-check.yml.
 *
 *   node scripts/live/live-check.mjs baseline            how the site does right now
 *   node scripts/live/live-check.mjs check [--dry-run]   wait, check, undo if broken
 *
 * Settings come from the environment: AFTER (the pushed commit), BEFORE (main
 * before the push, optional), BASELINE (what `baseline` printed, optional),
 * GITHUB_RUN_ATTEMPT (optional), GITHUB_REPOSITORY and GITHUB_TOKEN (optional for a dry run).
 */
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { recordBaseline, runLiveCheck } from "./flow.mjs";
import { createGitHub } from "./github.mjs";
import { getPage } from "./http.mjs";
import { probeAll } from "./probes.mjs";
import { describeChange, undoChange } from "./undo.mjs";

const { env } = process;
const FULL_SHA = /^[0-9a-f]{40}$/;
const UNKNOWN_BASELINE = { health: {}, counts: {} };

// Standard output is kept free for the result of `baseline`.
const log = line => console.error(line);

function readCommit(name, { required }) {
  const value = env[name] ?? "";
  if (value ? FULL_SHA.test(value) : !required) return value;
  throw new Error(`${name} must be a full commit id`);
}

function readBaseline() {
  // "Re-run failed jobs" hands over the old record, however long ago it was.
  if (Number(env.GITHUB_RUN_ATTEMPT ?? 1) > 1) {
    log("This is a rerun, so the record of the site before is out of date.");
    return UNKNOWN_BASELINE;
  }
  try {
    return { ...UNKNOWN_BASELINE, ...JSON.parse(env.BASELINE) };
  } catch {
    log("There is no record of the site before this change.");
    return UNKNOWN_BASELINE;
  }
}

function connect(dryRun) {
  const clock = { now: () => performance.now(), sleep: ms => sleep(ms) };
  const repo = process.cwd();
  return {
    clock,
    log,
    probe: usualCounts => probeAll(getPage, usualCounts),
    undo: (change, tip) => undoChange(repo, change, tip, { dryRun }),
    github: createGitHub({
      repository: env.GITHUB_REPOSITORY,
      token: env.GITHUB_TOKEN,
      clock,
      log,
      dryRun,
    }),
  };
}

async function baseline(deps) {
  const after = readCommit("AFTER", { required: true });
  const result = JSON.stringify(await recordBaseline(deps, after));
  console.log(result);
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `baseline=${result}\n`);
  }
}

async function check(deps) {
  const sha = readCommit("AFTER", { required: true });
  const before = readCommit("BEFORE", { required: false });
  const outcome = await runLiveCheck(deps, {
    sha,
    change: await describeChange(process.cwd(), before, sha),
    baseline: readBaseline(),
    runUrl: `https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID ?? ""}`,
  });
  log(`Outcome: ${outcome}`);
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `Live check: ${outcome}\n`);
  }
  // Red, also after a successful undo: the change that was merged isn't live.
  if (outcome === "undone" || outcome === "needs-person") process.exitCode = 1;
}

const commands = { baseline, check };
const [command, ...flags] = process.argv.slice(2);
if (!Object.hasOwn(commands, command ?? "")) {
  throw new Error("Use: live-check.mjs baseline | check [--dry-run]");
}
await commands[command](connect(flags.includes("--dry-run")));
