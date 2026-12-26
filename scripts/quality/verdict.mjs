/** Decides whether a build is good enough to replace the current one. */

import { METRICS } from "./metrics.mjs";
import { countAllTests, judgeRemoval } from "./removed-tests.mjs";

const MAINTENANCE_BRANCH = /^claude\/maintenance-/;

/**
 * `base` and `head` are measurements: { sha, metrics, unavailable }.
 * `removedTests` is the declaration found in the commits, or null.
 * `firstComparison` says that the current version is older than this check, so
 * that some of its numbers can't exist.
 */
export function judge({
  base,
  head,
  branch,
  removedTests,
  firstComparison = false,
}) {
  const removal = judgeRemoval(base.metrics, head.metrics, removedTests);
  const context = { base, head, removal, firstComparison };
  const judged = METRICS.map(metric => judgeMetric(metric, context));
  const results = [...judged, ...metricsWithoutRule(base, head)];
  const problems = judged.flatMap(result => result.problem ?? []);

  const mustImprove = MAINTENANCE_BRANCH.test(branch);
  if (mustImprove && !results.some(result => result.status === "better")) {
    problems.push(
      "A maintenance branch has to improve something: one more passing test, or a number that got better by more than its tolerance."
    );
  }
  return { passed: problems.length === 0, problems, results, removedTests };
}

function judgeMetric(metric, { base, head, removal, firstComparison }) {
  // Tests that failed in the current version still exist and may not vanish.
  const before = metric.failures
    ? countAllTests(base.metrics, metric)
    : base.metrics[metric.name];
  const after = head.metrics[metric.name];
  const result = (status, problem) => ({
    ...metric,
    before,
    after,
    status,
    problem,
  });

  if (after === undefined) {
    return result(
      "missing",
      `${metric.label}: no number for this build (${whyMissing(head, metric)}).`
    );
  }
  if (metric.mustBeZero && after > 0) {
    return result("worse", `${metric.label}: ${after}, but it has to be 0.`);
  }
  if (metric.countsTests && after === 0) {
    return result("worse", `${metric.label}: not a single one.`);
  }
  if (before === undefined) {
    return firstComparison
      ? result("new")
      : result(
          "missing",
          `${metric.label}: no number for the current version (${whyMissing(base, metric)}). Rerun the check. If main itself is broken, a person has to decide.`
        );
  }

  const status = compare(metric, before, after);
  if (status !== "worse") return result(status);
  if (metric.neverBlocks) return result("noted");
  if (isExplained(metric, { base, head, removal })) return result("explained");
  return result("worse", describeLoss(metric, before, after, removal));
}

const whyMissing = (build, { name }) =>
  build.unavailable[name] ?? "nothing measured it";

function compare(metric, before, after) {
  const isHigherBetter = metric.better === "higher";
  const gain = isHigherBetter ? after - before : before - after;
  const tolerance = isPastLimit(metric, after)
    ? 0
    : Math.max(metric.absolute, metric.relative * before);
  if (gain < -tolerance) return "worse";
  return gain > Math.max(metric.absolute, metric.relative * before)
    ? "better"
    : "same";
}

function isPastLimit({ better, limit }, value) {
  if (limit === undefined) return false;
  return better === "higher" ? value < limit : value > limit;
}

function isExplained(metric, { base, head, removal }) {
  if (metric.countsTests) return removal.explained;
  // Deleting tested code lowers the share of tested code, but leaves nothing
  // untested that was tested before.
  const { uncoveredLines } = metric;
  return (
    uncoveredLines !== undefined &&
    head.metrics[uncoveredLines] <= base.metrics[uncoveredLines]
  );
}

function describeLoss(metric, before, after, removal) {
  const loss =
    `${metric.label}: went from ${before} to ${after} ${metric.unit}`.trim();
  if (metric.countsTests) return `${loss}. ${removal.advice}`;
  return isPastLimit(metric, after)
    ? `${loss}. Its limit is ${metric.limit} ${metric.unit}, and past that it may not get worse at all.`
    : `${loss}, which is worse than its tolerance allows.`;
}

/** The rules may come from the current version, which can't know new metrics. */
function metricsWithoutRule(base, head) {
  const known = new Set(METRICS.map(metric => metric.name));
  return Object.keys(head.metrics)
    .filter(name => !known.has(name))
    .map(name => ({
      name,
      label: name,
      unit: "",
      before: base.metrics[name],
      after: head.metrics[name],
      status: "no rule",
    }));
}
