import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { lastLines, run, withTempDir } from "./command.mjs";

const PIP_AUDIT = "pip-audit==2.10.1";
const ATTEMPTS = 3;
const PAUSE_MS = 5000;

/** Checks the packages that production installs, in their locked versions. */
export function measurePythonVulnerabilities(checkout) {
  return withTempDir(async dir => {
    const cwd = path.join(checkout, "backend");
    const packages = path.join(dir, "requirements.txt");
    const exported = await run(
      "uv",
      [
        "export",
        "--frozen",
        "--no-dev",
        "--no-emit-project",
        "--quiet",
        `--output-file=${packages}`,
      ],
      { cwd }
    );
    if (exported.exitCode !== 0) throw new Error(lastLines(exported));

    for (let attempt = 1; ; attempt++) {
      const result = await run(
        "uvx",
        [
          PIP_AUDIT,
          "--requirement",
          packages,
          "--disable-pip",
          "--format=json",
          "--progress-spinner=off",
        ],
        { cwd }
      );
      const vulnerable = countVulnerablePackages(result.stdout);
      if (vulnerable !== undefined) {
        return { vulnerable_python_packages: vulnerable };
      }
      if (attempt === ATTEMPTS) throw new Error(lastLines(result));
      await sleep(PAUSE_MS * attempt);
    }
  });
}

/** Undefined when nothing was checked, which is not a zero. */
export function countVulnerablePackages(output) {
  let report;
  try {
    report = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!report?.dependencies?.length) return undefined;
  return report.dependencies.filter(({ vulns }) => vulns?.length > 0).length;
}
