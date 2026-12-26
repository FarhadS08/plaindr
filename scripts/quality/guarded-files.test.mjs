import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { findGuardedChanges } from "./guarded-files.mjs";

const guarded = (files, before = {}, after = {}) =>
  findGuardedChanges(files, {
    before: file => before[file] ?? "",
    after: file => after[file] ?? "",
  });

describe("findGuardedChanges", () => {
  it("lets ordinary work through", () => {
    const files = [
      "client/src/App.tsx",
      "backend/src/plaindr/config.py",
      "backend/tests/test_a.py",
      "backend/scripts/a.sh",
      "e2e/journeys/chat.spec.ts",
      "docs/maintenance-backlog.md",
      "pnpm-lock.yaml",
    ];
    assert.deepEqual(guarded(files), []);
  });

  for (const file of [
    ".github/workflows/quality.yml",
    ".github/actions/new/action.yml",
    "scripts/quality/metrics.mjs",
    "scripts/live/decide.mjs",
    "e2e/support/qualityReporter.ts",
    "playwright.config.ts",
    "vitest.config.ts",
    "vitest.workspace.ts",
    "tsconfig.json",
    "backend/ruff.toml",
    "backend/src/.ruff.toml",
    "backend/pytest.ini",
    "backend/.coveragerc",
    "pnpm-workspace.yaml",
  ]) {
    it(`stops at ${file}`, () => assert.deepEqual(guarded([file]), [file]));
  }

  const inPyproject = (before, after) =>
    guarded(
      ["backend/pyproject.toml"],
      { "backend/pyproject.toml": before },
      { "backend/pyproject.toml": after }
    ).length > 0;

  it("tells a new Python package from new tool settings", () => {
    const file = (version, rules) =>
      `[project]\ndependencies = ["fastapi>=${version}"]\n\n[tool.ruff.lint]\nselect = [${rules}]\n`;
    assert.equal(inPyproject(file(1, '"E"'), file(2, '"E"')), false);
    assert.equal(inPyproject(file(1, '"E"'), file(1, '"E9"')), true);
    assert.equal(
      inPyproject(file(1, '"E"'), `${file(1, '"E"')}[tool.coverage.run]\n`),
      true
    );
  });

  const inPackageJson = (before, after) =>
    guarded(
      ["package.json"],
      { "package.json": JSON.stringify(before) },
      { "package.json": JSON.stringify(after) }
    ).length > 0;

  it("tells a new website package from new commands", () => {
    const scripts = { build: "vite build" };
    const base = { scripts, dependencies: { react: "19.0.0" } };
    const newer = { scripts, dependencies: { react: "19.1.0" } };
    assert.equal(inPackageJson(base, newer), false);
    assert.equal(inPackageJson(base, { ...base, scripts: {} }), true);
    const quiet = { ...base, pnpm: { auditConfig: { ignoreCves: ["x"] } } };
    assert.equal(inPackageJson(base, quiet), true);
  });

  it("stops at settings that can't be read", () => {
    const files = { "package.json": "{" };
    assert.deepEqual(guarded(["package.json"], files, files), ["package.json"]);
  });
});
