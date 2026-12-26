/**
 * @typedef {object} Facts
 * @property {import("./deploys.mjs").Deploys | null} deploys null when unreadable
 * @property {import("./judge.mjs").LiveVerdict} live
 * @property {import("./judge.mjs").Baseline} baseline
 * @property {import("./undo.mjs").Change} change
 * @property {boolean | null} mainIsUnchanged null when unreadable
 * @property {boolean | null} startWasHealthy Whether main before the change
 *   passed this check itself. null when unreadable
 *
 * @typedef {object} Decision
 * @property {"none" | "revert" | "report"} action
 * @property {string[]} problems What is wrong.
 * @property {string[]} why Why the change was not undone.
 */

const SERVICE_LABELS = { website: "website", backend: "backend" };
const SERVICES = Object.keys(SERVICE_LABELS);

const NOT_DEPLOYED = [
  /^(docs|\.github|scripts|\.claude|e2e)\//,
  /^[^/]+\.(md|pdf|csv)$/,
  /^(playwright|vitest)\.config\.ts$/,
  /\.(test|spec)\.[jt]sx?$/,
  /^backend\/(tests\/|[^/]+\.md$)/,
];

/** The services whose behaviour a set of changed files can affect. */
export function servicesChangedBy(files) {
  const affects = {
    website: file => !file.startsWith("backend/"),
    backend: file =>
      file.startsWith("backend/") || file.startsWith("supabase/"),
  };
  const deployed = files.filter(
    file => !NOT_DEPLOYED.some(pattern => pattern.test(file))
  );
  return SERVICES.filter(service => deployed.some(affects[service]));
}

/** A service with unchanged code that can't be deployed points to Railway. */
function excuseFromRailway(deploys, changedServices) {
  const isRailwayTrouble = SERVICES.some(
    service =>
      deploys?.[service] === "failed" && !changedServices.includes(service)
  );
  return isRailwayTrouble
    ? "Railway failed to deploy a service that this change doesn't touch, so the trouble is probably on Railway's side."
    : null;
}

function deployProblems(deploys, changedServices) {
  return SERVICES.filter(service => deploys?.[service] === "failed").map(
    service => ({
      text: `Railway could not deploy the ${SERVICE_LABELS[service]}.`,
      excuse:
        excuseFromRailway(deploys, changedServices) ??
        "Railway keeps the old version running when a deploy fails. Deploying again on Railway may be enough.",
    })
  );
}

function liveProblems({ live, deploys, baseline }, changedServices) {
  if (live.state === "healthy") return [];
  const excuseFor = ({ name, service, cause }) => {
    if (live.state !== "broken") {
      return "The site works on and off, so this check can't be sure of the cause.";
    }
    if (cause === "outside") {
      return `${name}: the network or Railway is at fault, not the code.`;
    }
    if (baseline.health[name] === "failing") {
      return `${name}: this was already failing before the change went live.`;
    }
    if (!changedServices.includes(service)) {
      return `${name}: the change doesn't touch the ${SERVICE_LABELS[service]}.`;
    }
    if (baseline.health[name] !== "working") {
      return `${name}: it is not known how this was before the change went live.`;
    }
    if (deploys?.[service] !== "succeeded" && deploys?.[service] !== "failed") {
      return `${name}: there is no sign that the new version is live yet.`;
    }
    return excuseFromRailway(deploys, changedServices);
  };
  return live.failures.map(failure => ({
    text: `${failure.name} ${failure.reason}.`,
    excuse: excuseFor(failure),
  }));
}

function unfinishedDeploys(deploys) {
  return SERVICES.filter(service => deploys?.[service] === "pending").map(
    service => ({
      text: `Railway did not finish deploying the ${SERVICE_LABELS[service]} in time.`,
      excuse: "An unfinished deploy may still go through.",
    })
  );
}

/** Until the new version answers, a healthy site only speaks for the old one. */
function unconfirmedDeploys(deploys, changedServices) {
  return changedServices
    .filter(service => !deploys || deploys[service] === "none")
    .map(service => ({
      text: `Nothing shows that Railway deployed the ${SERVICE_LABELS[service]}.`,
      excuse:
        "The new version may still go live later, and nothing would check it then.",
    }));
}

function weeklyJobProblem(deploys) {
  if (deploys?.weeklyJob !== "failed") return [];
  return [
    {
      text: "Railway marked the weekly job as failed.",
      excuse:
        "Railway shows a failed weekly run the same way as a failed deploy, so this alone is no reason to undo a change.",
    },
  ];
}

function reasonsNotToUndo({ change, mainIsUnchanged, startWasHealthy }) {
  const reasons = [];
  if (mainIsUnchanged === null) {
    reasons.push("GitHub didn't say whether main still ends with this change.");
  } else if (!mainIsUnchanged) {
    reasons.push("There is already a newer commit on main.");
  }
  if (!startWasHealthy) {
    reasons.push(
      "Main as it was before this change never passed this check, as far as GitHub tells. So an earlier change may be the cause."
    );
  }
  if (change.containsRevert) {
    reasons.push(
      "This change is itself a revert, or holds one. Undoing it could go round in circles."
    );
  }
  if (change.problem) reasons.push(change.problem);
  return reasons;
}

/**
 * @param {Facts} facts
 * @returns {Decision}
 */
export function decide(facts) {
  const changedServices = servicesChangedBy(facts.change.files);
  const found = [
    ...deployProblems(facts.deploys, changedServices),
    ...liveProblems(facts, changedServices),
    ...unfinishedDeploys(facts.deploys),
    ...unconfirmedDeploys(facts.deploys, changedServices),
    ...weeklyJobProblem(facts.deploys),
  ];
  const problems = found.map(problem => problem.text);
  if (found.length === 0) return { action: "none", problems, why: [] };

  const why = found.every(problem => problem.excuse)
    ? [...new Set(found.map(problem => problem.excuse))]
    : reasonsNotToUndo(facts);
  return { action: why.length > 0 ? "report" : "revert", problems, why };
}
