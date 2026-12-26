/**
 * Finds changes to the checks themselves. A build that brings its own rules
 * can't be judged by them, so such a change is never merged automatically.
 */

const GUARDED = [
  /^\.github\//,
  /^scripts\/(quality|live)\//,
  /^e2e\/support\//,
  /^(playwright|vitest)\.[^/]+$/,
  /^tsconfig[^/]*\.json$/,
  /^(pnpm-workspace\.yaml|\.npmrc|\.pnpmfile\.cjs)$/,
  // Any of these would win over the settings in pyproject.toml.
  /^backend\/(.+\/)?(\.?ruff\.toml|pytest\.(ini|toml)|\.pytest\.ini|\.coveragerc|tox\.ini|setup\.cfg)$/,
];

/** Files that change often, of which only some settings belong to the checks. */
const GUARDED_SETTINGS = {
  "package.json": text => {
    const { scripts, pnpm } = JSON.parse(text);
    return JSON.stringify({ scripts, audit: pnpm?.auditConfig });
  },
  "backend/pyproject.toml": text =>
    text
      .split(/^(?=\[)/m)
      .filter(section => section.startsWith("[tool."))
      .join(""),
};

/**
 * @param {string[]} files The files a change touches.
 * @param {{ before: (file: string) => string, after: (file: string) => string }} read
 */
export function findGuardedChanges(files, read) {
  return files.filter(file => {
    const settingsIn = GUARDED_SETTINGS[file];
    if (!settingsIn) return GUARDED.some(pattern => pattern.test(file));
    try {
      return settingsIn(read.before(file)) !== settingsIn(read.after(file));
    } catch {
      return true;
    }
  });
}
