/**
 * Fewer passing tests are normally a loss. When tests or user journeys go on
 * purpose, for example together with dead code, a commit says how many fewer
 * there are in the whole pull request, on a line of its own:
 *
 *     Tests-removed: 3 the exporter they covered was unused
 *
 * The number has to be exact, and a large one is left to a person. The reason
 * is a statement, not a proof: it stays in the history and is shown in the
 * report, so a wrong one can be found.
 */

import { METRICS } from "./metrics.mjs";

const LINE = /^Tests-removed:(.*)$/im;
const DECLARATION = /^(\d{1,4})\s+(\S.*)$/;
const MOST_WITHOUT_A_PERSON = 40;

/**
 * Reads the declaration from commit messages, newest first. Only the newest
 * one counts, so that a later commit can correct a wrong number.
 * @returns {{ count: number, reason: string } | null}
 */
export function findRemovedTests(messages) {
  const line = LINE.exec(messages);
  if (!line) return null;
  const match = DECLARATION.exec(line[1].trim());
  if (!match) {
    throw new Error(
      `Write "Tests-removed: <how many> <why>", not "${line[0].trim()}"`
    );
  }
  return { count: Number(match[1]), reason: match[2] };
}

/** The tests a build is known to have, whether they passed or not. */
export function countAllTests(metrics, { name, failures }) {
  const passed = metrics[name];
  return passed === undefined ? undefined : passed + (metrics[failures] ?? 0);
}

/**
 * Whether the declaration accounts for every missing test. One declaration
 * covers all suites, so it can't be spent twice.
 * @returns {{ explained: boolean, advice: string }}
 */
export function judgeRemoval(base, head, declaration) {
  const missing = METRICS.filter(metric => metric.countsTests)
    .map(metric => countAllTests(base, metric) - head[metric.name])
    .filter(lost => lost > 0)
    .reduce((total, lost) => total + lost, 0);

  if (missing > MOST_WITHOUT_A_PERSON) {
    return {
      explained: false,
      advice: `${missing} tests fewer is more than this check accepts by itself: a person has to look at it.`,
    };
  }
  if (declaration?.count === missing) return { explained: true, advice: "" };

  const wrongCount = declaration
    ? `The newest Tests-removed line says ${declaration.count}, but ${missing} fewer pass in all. `
    : "";
  return {
    explained: false,
    advice: `${wrongCount}If they were removed on purpose, say so on a line of its own in a commit message: "Tests-removed: ${missing} the code they covered is gone".`,
  };
}
