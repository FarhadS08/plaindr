/** Turns a verdict into the Markdown shown on the check's page. */

const STATUS_TEXT = {
  better: "✅ better",
  same: "same",
  new: "new",
  explained: "less, explained",
  noted: "worse, not judged",
  worse: "❌ worse",
  missing: "❌ no number",
  "no rule": "not judged yet",
};

export function renderReport({ passed, problems, results, removedTests }) {
  const sections = [
    passed
      ? "## Better than before, or just as good"
      : "## Not better than before",
    list(problems.map(plainText)),
    table(results),
    removedTests &&
      `Tests removed on purpose: ${removedTests.count}, ${plainText(removedTests.reason)}`,
  ];
  return `${sections.filter(Boolean).join("\n\n")}\n`;
}

const list = items => items.map(item => `- ${item}`).join("\n");

function table(results) {
  const rows = results.map(({ label, unit, before, after, status }) => {
    const cells = [
      plainText(label),
      amount(before, unit),
      amount(after, unit),
      change(before, after, unit),
      STATUS_TEXT[status],
    ];
    return `| ${cells.join(" | ")} |`;
  });
  return [
    "| | Now | This build | Change | |",
    "| --- | ---: | ---: | ---: | --- |",
    ...rows,
  ].join("\n");
}

function amount(value, unit) {
  return value === undefined ? "–" : `${round(value)} ${unit}`.trim();
}

function change(before, after, unit) {
  if (before === undefined || after === undefined) return "";
  const difference = round(after - before);
  if (difference === 0) return "";
  return `${difference > 0 ? "+" : ""}${amount(difference, unit)}`;
}

const round = value => Number(value.toFixed(2));

/** Commit messages are written by whoever opens the pull request. */
const plainText = text => text.replace(/[|<>`[\]\r\n]/g, " ");
