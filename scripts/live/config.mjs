const SECOND = 1000;
const MINUTE = 60 * SECOND;

export const websiteUrl = "https://plaindr.com/";
export const backendUrl =
  "https://plaindr-backend-production-5862.up.railway.app";

/** The commit status name Railway uses for each service. */
export const RAILWAY_STATUS_NAMES = {
  website: "AI Policy Whisperer - ai-policy-whisperer",
  backend: "AI Policy Whisperer - plaindr-backend",
  weeklyJob: "AI Policy Whisperer - plaindr",
};

/** The commit status that says a commit was live and passed this check. */
export const HEALTHY_STATUS_NAME = "Live site healthy";

// Railway reports the first status about 5 seconds after a push and finished
// within 3 minutes on every push so far. The limits leave room for a slow day.
export const DEPLOY_LIMITS = {
  pollMs: 10 * SECOND,
  waitForFirstStatusMs: 4 * MINUTE,
  maxWaitMs: 15 * MINUTE,
};

// After a deploy the backend needs up to about two minutes to load its data.
export const LIVE_LIMITS = {
  pollMs: 15 * SECOND,
  graceMs: 5 * MINUTE,
  maxWaitMs: 10 * MINUTE,
  goodRoundsNeeded: 3,
  badRoundsNeeded: 4,
};

// Short, because the old version is only up until the new one replaces it.
export const BASELINE_ROUNDS = { count: 3, pauseMs: 3 * SECOND };

export const REQUEST_TIMEOUT_MS = 20 * SECOND;
