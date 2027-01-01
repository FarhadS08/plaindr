/** The concept watchlist has to find a topic in every form of its words. */

import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { describe, expect, it } from "vitest";
import type { DiffDocument } from "@/lib/api";
import { ConceptWatchlist } from "./OverviewWidgets";

const LABELS = {
  training: "Training opt-out",
  retention: "Data retention",
  sharing: "Third-party sharing",
  eu: "EU / GDPR",
  deletion: "Deletion rights",
  security: "Security &amp; breach",
  minors: "Child / minor use",
  advertising: "Advertising &amp; marketing",
};

/** The topics shown for one change with this summary. */
function topicsOf(summary: string): string[] {
  const diff = {
    id: "d1",
    author_id: "acme",
    computed_at: new Date().toISOString(),
    analysis: { summary, key_changes: [], consequences: "", risk_level: "low" },
  } as unknown as DiffDocument;
  const html = renderToStaticMarkup(
    <Router ssrPath="/dashboard">
      <ConceptWatchlist diffs={[diff]} companies={[]} />
    </Router>
  );
  return Object.values(LABELS).filter(label => html.includes(`>${label}<`));
}

describe("ConceptWatchlist", () => {
  it.each([
    ["training", "Chats are used for training."],
    ["training", "Your chats may be used for fine-tuning."],
    ["training", "Chats are used to fine-tune new versions."],
    ["training", "Models are trained on your chats."],
    ["training", "We may train our models on your chats."],
    ["training", "Chats help with model improvements."],
    ["retention", "Chats are retained for 30 days."],
    ["retention", "The company retains chats."],
    ["retention", "New retention periods apply."],
    ["sharing", "Shares data with third-party vendors."],
    ["sharing", "Shares data with third parties."],
    ["sharing", "Names every third party."],
    ["sharing", "Explains its data sharing."],
    ["sharing", "Covers the disclosure of chats."],
    ["sharing", "May disclose chats."],
    ["sharing", "Lists two new subprocessors."],
    ["sharing", "Lists a new sub-processor."],
    ["eu", "Adds the standard contractual clauses."],
    ["deletion", "Chats are deleted on request."],
    ["deletion", "Deleting a chat takes effect at once."],
    ["security", "Reports breaches within 72 hours."],
    ["security", "Chats are encrypted."],
    ["security", "Explains how to report vulnerabilities."],
    ["minors", "Children may not use the service."],
    ["minors", "The service isn't meant for minors."],
    ["minors", "Asks for a child's age."],
    ["advertising", "Shows advertising in the free plan."],
    ["advertising", "Works with advertisers."],
    ["advertising", "Sells space for advertisements."],
    ["advertising", "Sends promotions by email."],
  ] as const)("finds %s in: %s", (topic, summary) => {
    expect(topicsOf(summary)).toContain(LABELS[topic]);
  });

  it.each([
    "Removes a childish joke.",
    "A minority of users is affected.",
    "Third paragraph moved up.",
    "The logo is new.",
  ])("finds nothing in: %s", summary => {
    expect(topicsOf(summary)).toEqual([]);
  });
});
