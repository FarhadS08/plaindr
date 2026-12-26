import { LIVE_LIMITS } from "./config.mjs";

/**
 * @typedef {import("./probes.mjs").ProbeResult} ProbeResult
 * @typedef {{ state: "waiting" | "healthy" | "broken" | "unstable", failures: ProbeResult[] }} LiveVerdict
 * @typedef {{ health: Record<string, "working" | "failing" | "unknown">, counts: Record<string, number> }} Baseline
 */

const failuresIn = round => round.filter(result => !result.ok);

/**
 * Judge the live site from all rounds of checks so far. Broken means that the
 * same check failed several times in a row after the start-up time.
 * @param {ProbeResult[][]} rounds
 * @returns {LiveVerdict}
 */
export function judgeRounds(rounds, elapsedMs) {
  const { goodRoundsNeeded, badRoundsNeeded, graceMs, maxWaitMs } = LIVE_LIMITS;
  const latest = rounds.at(-1) ?? [];
  const lastGood = rounds.slice(-goodRoundsNeeded);
  if (
    lastGood.length === goodRoundsNeeded &&
    lastGood.every(round => failuresIn(round).length === 0)
  ) {
    return { state: "healthy", failures: [] };
  }

  const recent = rounds.slice(-badRoundsNeeded);
  const lasting = failuresIn(latest).filter(({ name }) =>
    recent.every(round => failuresIn(round).some(f => f.name === name))
  );
  if (
    elapsedMs >= graceMs &&
    recent.length === badRoundsNeeded &&
    lasting.length > 0
  ) {
    return { state: "broken", failures: lasting };
  }

  if (elapsedMs < maxWaitMs) return { state: "waiting", failures: [] };
  const byName = new Map(recent.flatMap(failuresIn).map(f => [f.name, f]));
  return { state: "unstable", failures: [...byName.values()] };
}

/**
 * Summarise how the site did before the change went live. A service whose new
 * version was already live by then, or may have been, tells us nothing about
 * the old one.
 * @param {ProbeResult[][]} rounds
 * @param {Partial<import("./deploys.mjs").Deploys> | null} deploysAfterRounds null when unreadable
 * @returns {Baseline}
 */
export function summariseBaseline(rounds, deploysAfterRounds) {
  const baseline = { health: {}, counts: {} };
  for (const { name, service } of rounds[0] ?? []) {
    if (!deploysAfterRounds || deploysAfterRounds[service] === "succeeded") {
      baseline.health[name] = "unknown";
      continue;
    }
    const good = rounds.flat().findLast(r => r.name === name && r.ok);
    baseline.health[name] = good ? "working" : "failing";
    if (good?.count) baseline.counts[name] = good.count;
  }
  return baseline;
}
