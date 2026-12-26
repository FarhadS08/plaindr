/** The words people read. The repository is public: no server answers here. */

const DATABASE_FILE = /^(supabase\/migrations|drizzle)\//;
const WORKFLOW_FILE = /^\.github\/workflows\//;

const bullets = items => items.map(item => `- ${item}`).join("\n");

const UNDO_TEXT = {
  undone: result =>
    `The change was undone on main with commit ${result.sha}. A check of the site after that follows as a comment.`,
  conflict: () =>
    "The change could not be undone automatically, because later work builds on it. This needs a person.",
  "push-refused": () =>
    "The undo was ready, but GitHub refused it: main may have a newer commit or be protected. This needs a person.",
  "dry-run": () =>
    "This was a dry run. The undo works, and nothing was changed on main.",
};

const WORKFLOW_NOTE =
  "The change holds files in .github/workflows. The automatic check isn't allowed to change those, so undo it by hand.";

const DATABASE_NOTE =
  "The change also holds a database change. Undoing the code does not undo the database, so please check that by hand.";

/**
 * @param {object} facts
 * @param {string} facts.sha
 * @param {import("./undo.mjs").Change} facts.change
 * @param {import("./decide.mjs").Decision} facts.decision
 * @param {import("./undo.mjs").UndoResult | null} facts.undoResult
 * @param {string} facts.runUrl
 */
export function writeIssue({ sha, change, decision, undoResult, runUrl }) {
  const has = pattern => change.files.some(file => pattern.test(file));
  const outcome = undoResult
    ? UNDO_TEXT[undoResult.outcome](undoResult)
    : `The change was not undone. This needs a person.\n\n${bullets(decision.why)}`;
  const notes = [
    undoResult?.outcome === "push-refused" && has(WORKFLOW_FILE)
      ? WORKFLOW_NOTE
      : null,
    has(DATABASE_FILE) ? DATABASE_NOTE : null,
  ];
  return {
    title: `Live site check failed after ${sha.slice(0, 7)}`,
    body: [
      `The check of the live site after commit ${sha} found a problem.`,
      `**What is wrong**\n\n${bullets(decision.problems)}`,
      `**What happened next**\n\n${outcome}`,
      ...notes.filter(Boolean),
      `Details: ${runUrl}`,
    ].join("\n\n"),
  };
}

/** @param {import("./decide.mjs").Decision} decision */
export function writeFollowUp(decision) {
  if (decision.action === "none") {
    return "The undo is live and the site works again.";
  }
  return [
    "The site still has a problem after the undo. This needs a person now.",
    bullets(decision.problems),
  ].join("\n\n");
}
