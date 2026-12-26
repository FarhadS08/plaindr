import { setTimeout as sleep } from "node:timers/promises";

import { lastLines, run } from "./command.mjs";

const ATTEMPTS = 3;
const PAUSE_MS = 5000;

export async function measureVulnerabilities(checkout) {
  for (let attempt = 1; ; attempt++) {
    const result = await run("pnpm", ["audit", "--json"], { cwd: checkout });
    const vulnerable = countSeriousPackages(result.stdout);
    if (vulnerable !== undefined) {
      return { vulnerable_packages_high: vulnerable };
    }
    if (attempt === ATTEMPTS) throw new Error(lastLines(result));
    await sleep(PAUSE_MS * attempt);
  }
}

/** Undefined when the registry gave no real answer, which is not a zero. */
export function countSeriousPackages(output) {
  let report;
  try {
    report = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!report?.advisories || !report.metadata?.vulnerabilities)
    return undefined;
  const serious = Object.values(report.advisories).filter(
    ({ severity }) => severity === "high" || severity === "critical"
  );
  return new Set(serious.map(advisory => advisory.module_name)).size;
}
