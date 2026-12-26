import type {
  Company,
  DiffDocument,
  Policy,
  QuerySource,
} from "../../client/src/lib/api";

const HOUR_MS = 3_600_000;

function daysAgo(days: number): string {
  // An hour extra keeps "3 days ago" from turning into "2 days ago".
  return new Date(Date.now() - days * 24 * HOUR_MS - HOUR_MS).toISOString();
}

function uuid(kind: number, index: number): string {
  const head = String(kind).padStart(8, "0");
  return `${head}-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

export interface Library {
  companies: Company[];
  policies: Policy[];
  diffs: DiffDocument[];
}

function company(index: number, name: string, category: string): Company {
  const slug = name.toLowerCase().replace(/\W+/g, "-");
  return {
    id: uuid(1, index),
    name,
    slug,
    category,
    main_url: `https://${slug}.example`,
  };
}

function policy(
  index: number,
  owner: Company,
  title: string,
  policyType: string
): Policy {
  return {
    id: uuid(2, index),
    author_id: owner.id,
    title,
    policy_type: policyType,
    source_url: `${owner.main_url}/legal/${policyType}`,
    content: `${title}\n\nWe keep conversations for 30 days and then delete them.`,
    version: 2,
    effective_date: "2026-01-15",
    scraped_at: daysAgo(2),
  };
}

const novachat = company(1, "Novachat", "assistant");
const pixelforge = company(2, "Pixelforge", "image");
const scribewell = company(3, "Scribewell", "writing");

export const novachatPrivacy = policy(
  1,
  novachat,
  "Novachat Privacy Policy",
  "privacy_policy"
);
export const pixelforgeTerms = policy(
  3,
  pixelforge,
  "Pixelforge Terms of Service",
  "terms_of_service"
);

/** A change that the analysis rated as high risk. */
export const retentionChange: DiffDocument = {
  id: uuid(3, 1),
  source_url: novachatPrivacy.source_url,
  author_id: novachat.id,
  old_version_id: uuid(4, 1),
  new_version_id: uuid(4, 2),
  old_version: 1,
  new_version: 2,
  old_effective_date: "2025-06-01",
  new_effective_date: "2026-01-15",
  diff_text: [
    "--- v1",
    "+++ v2",
    "@@ -1,3 +1,3 @@",
    " How long we keep your data",
    "-We keep conversations for 7 days.",
    "+We keep conversations for 30 days and then delete them.",
    " You can delete a conversation at any time.",
  ].join("\n"),
  stats: { lines_added: 1, lines_removed: 1, hunks: 1 },
  analysis: {
    summary: "Novachat now keeps conversations for 30 days instead of 7.",
    key_changes: [
      {
        section: "Data retention",
        change_type: "modified",
        description: "The retention period grew from 7 to 30 days.",
        severity: "warning",
      },
    ],
    consequences: "Deleted text stays on their servers for longer.",
    risk_level: "high",
  },
  analysis_status: "completed",
  computed_at: daysAgo(1),
};

const unratedChange: DiffDocument = {
  ...retentionChange,
  id: uuid(3, 2),
  source_url: pixelforgeTerms.source_url,
  author_id: pixelforge.id,
  analysis: null,
  analysis_status: "pending",
  computed_at: daysAgo(12),
};

/** Three companies: small enough to know every item by name. */
export const smallLibrary: Library = {
  companies: [novachat, pixelforge, scribewell],
  policies: [
    novachatPrivacy,
    policy(2, novachat, "Novachat Terms of Service", "terms_of_service"),
    pixelforgeTerms,
    policy(4, scribewell, "Scribewell Privacy Policy", "privacy_policy"),
  ],
  diffs: [retentionChange, unratedChange],
};

/** About as many companies and policies as the real library has. */
export function fullSizeLibrary(): Library {
  const companies = Array.from({ length: 130 }, (_, i) =>
    company(100 + i, `Company ${i + 1}`, "assistant")
  );
  const types = [
    "privacy_policy",
    "terms_of_service",
    "usage_policy",
    "cookie_policy",
  ];
  const policies = Array.from({ length: 465 }, (_, i) => {
    const owner = companies[i % companies.length];
    const type = types[Math.floor(i / companies.length)];
    return policy(100 + i, owner, `${owner.name} ${type}`, type);
  });
  return { companies, policies, diffs: smallLibrary.diffs };
}

export const answer = {
  text: [
    "## Summary",
    "Novachat keeps conversations for 30 days and then deletes them [1].",
  ].join("\n"),
  sources: [
    {
      text: "We keep conversations for 30 days and then delete them.",
      source_url: novachatPrivacy.source_url,
      section_heading: "Data retention",
      policy_summary: null,
      relevance_score: 0.92,
      company_name: novachat.name,
      source_kind: "canonical",
    },
  ] satisfies QuerySource[],
};
