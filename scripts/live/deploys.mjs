import { DEPLOY_LIMITS, RAILWAY_STATUS_NAMES } from "./config.mjs";

/**
 * @typedef {"none" | "pending" | "succeeded" | "failed"} DeployState
 * @typedef {{ website: DeployState, backend: DeployState, weeklyJob: DeployState }} Deploys
 */

const DEPLOY_STATES = {
  pending: "pending",
  success: "succeeded",
  failure: "failed",
  error: "failed",
};

/**
 * Turn GitHub's list of commit statuses into one state per Railway service.
 * @returns {Deploys}
 */
export function summariseDeploys(statuses) {
  const newestState = name =>
    statuses
      .filter(status => status.context === name)
      .reduce(
        (newest, status) =>
          !newest || status.created_at > newest.created_at ? status : newest,
        null
      )?.state;
  return Object.fromEntries(
    Object.entries(RAILWAY_STATUS_NAMES).map(([service, name]) => [
      service,
      DEPLOY_STATES[newestState(name)] ?? "none",
    ])
  );
}

/** Whether there is nothing more to wait for. */
export function deploysAreSettled(deploys, elapsedMs) {
  if (elapsedMs >= DEPLOY_LIMITS.maxWaitMs) return true;
  // Not at the first failure: whether other services fail too tells a broken
  // change from trouble at Railway.
  const states = Object.values(deploys);
  if (states.includes("pending")) return false;
  return (
    !states.includes("none") || elapsedMs >= DEPLOY_LIMITS.waitForFirstStatusMs
  );
}
