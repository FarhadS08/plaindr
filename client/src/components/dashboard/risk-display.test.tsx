/**
 * A change without an AI analysis has an unknown risk. These tests render
 * every surface that shows a risk level and check that such a change is
 * never shown, counted or filtered as "low".
 */

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";
import type { Company, DiffDocument } from "@/lib/api";
import { SidebarProvider } from "@/components/ui/sidebar";
import DashboardPage from "@/pages/Dashboard";
import DiffsPage from "@/pages/Diffs";
import { AnalysisPanel } from "./AnalysisPanel";
import { AppSidebar } from "./AppSidebar";
import { CompanyWatchlist } from "./CompanyWatchlist";
import { DiffCard } from "./DiffCard";
import { riskOf, riskTone, type RiskLevel } from "./diff-helpers";
import { EmptyPromptsArea } from "./EmptyPromptsArea";
import { PulseChart, RiskLedger } from "./OverviewWidgets";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    organizations: { getActive: { useQuery: () => ({ data: null }) } },
    profiles: { get: { useQuery: () => ({ data: undefined, isLoading: true }) } },
    watchlist: {
      list: { useQuery: () => ({ data: [{ company_id: "acme" }] }) },
      add: { useMutation: () => ({}) },
      remove: { useMutation: () => ({}) },
    },
  },
}));
vi.mock("@/contexts/ClerkContext", () => ({
  useAuth: () => ({ user: null, signOut: () => {} }),
}));
vi.mock("@/contexts/ThemeContext", () => ({
  useTheme: () => ({ theme: "light", toggleTheme: () => {} }),
}));
// The page frame needs a signed-in browser session; the page body doesn't.
vi.mock("@/components/dashboard/DashboardShell", () => ({
  DashboardShell: ({ children }: { children: ReactNode }) => children,
}));

const DAY_MS = 86_400_000;
const LOW_DOT = riskTone("low").dot;

const acme: Company = {
  id: "acme",
  name: "Acme AI",
  slug: "acme",
  category: null,
  main_url: null,
};

let nextId = 0;

/** A change rated `risk`, or one whose analysis failed when `risk` is null. */
function change(risk: RiskLevel | null, daysAgo = 0): DiffDocument {
  nextId += 1;
  return {
    id: `diff-${nextId}`,
    source_url: "https://acme.test/privacy",
    author_id: acme.id,
    old_version_id: "a",
    new_version_id: "b",
    old_version: 1,
    new_version: 2,
    old_effective_date: null,
    new_effective_date: null,
    diff_text: "",
    stats: { lines_added: 3, lines_removed: 1, hunks: 1 },
    analysis: risk && {
      summary: `Rated ${risk}`,
      key_changes: [],
      consequences: "",
      risk_level: risk,
    },
    analysis_status: risk ? "completed" : "failed",
    computed_at: new Date(Date.now() - daysAgo * DAY_MS).toISOString(),
  };
}

function render(
  node: ReactNode,
  { search = "", data = {} }: { search?: string; data?: Record<string, unknown> } = {},
): string {
  const client = new QueryClient();
  for (const [key, value] of Object.entries(data)) {
    client.setQueryData([key], value);
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Router ssrPath="/dashboard" ssrSearch={search}>
        {node}
      </Router>
    </QueryClientProvider>,
  );
}

function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

describe("riskOf", () => {
  it.each(["low", "medium", "high", "critical"] as const)(
    "returns the rating of a change rated %s",
    level => {
      expect(riskOf(change(level))).toBe(level);
    },
  );

  it.each(["failed", "pending", "completed"] as const)(
    "returns not_analyzed when there is no analysis and the status is %s",
    analysis_status => {
      const diff: DiffDocument = { ...change(null), analysis_status };
      expect(riskOf(diff)).toBe("not_analyzed");
    },
  );

  it("returns not_analyzed when there is no change to rate", () => {
    expect(riskOf(null)).toBe("not_analyzed");
    expect(riskOf(undefined)).toBe("not_analyzed");
  });
});

describe("riskTone", () => {
  it("labels a change without analysis as not analyzed", () => {
    expect(riskTone("not_analyzed").label).toBe("Not analyzed");
  });

  it("draws a hollow marker for not analyzed and a filled one for every rating", () => {
    expect(riskTone("not_analyzed").dot).toContain("bg-transparent");
    for (const level of ["low", "medium", "high", "critical"] as const) {
      expect(riskTone(level).dot).not.toContain("bg-transparent");
    }
  });
});

describe("RiskLedger", () => {
  it("counts only analyzed changes and says how many are not analyzed", () => {
    const html = render(
      <RiskLedger
        diffs={[
          change("low"),
          change("low"),
          change("high"),
          change(null),
          change(null),
          change(null),
          change(null, 45),
        ]}
      />,
    );
    expect(textOf(html)).toContain("Critical 0 High 1 Medium 0 Low 2");
    expect(textOf(html)).toContain("3 of 6 changes not analyzed");
  });

  it("says nothing about missing analyses when every change is analyzed", () => {
    const html = render(<RiskLedger diffs={[change("low")]} />);
    expect(textOf(html)).not.toContain("not analyzed");
  });
});

describe("PulseChart", () => {
  it("does not draw a day of unanalyzed changes as low", () => {
    const html = render(<PulseChart diffs={[change(null), change(null)]} />);
    expect(html).not.toContain(LOW_DOT);
    expect(html).toMatch(/2 diffs on [\d-]+, 2 not analyzed/);
  });

  it("does not draw a day as low when one of its changes is unanalyzed", () => {
    const html = render(<PulseChart diffs={[change("low"), change(null)]} />);
    expect(html).not.toContain(LOW_DOT);
  });

  it("still shows the known risk of a day that also has unanalyzed changes", () => {
    const html = render(<PulseChart diffs={[change(null), change("high")]} />);
    expect(html).toContain(riskTone("high").dot);
  });

  it("draws a day as low when all of its changes were rated low", () => {
    const html = render(<PulseChart diffs={[change("low"), change("low")]} />);
    expect(html).toContain(LOW_DOT);
  });
});

describe("markers for a single change", () => {
  const surfaces: [string, (diff: DiffDocument) => string][] = [
    [
      "AppSidebar",
      diff =>
        render(
          <SidebarProvider>
            <AppSidebar />
          </SidebarProvider>,
          { data: { "sidebar-recent": [diff], "sidebar-companies": [acme] } },
        ),
    ],
    [
      "EmptyPromptsArea",
      diff =>
        render(<EmptyPromptsArea onPick={() => {}} />, {
          data: { "empty-pulse-diffs": [diff], "empty-pulse-companies": [acme] },
        }),
    ],
    [
      "CompanyWatchlist",
      diff =>
        render(<CompanyWatchlist diffs={[diff]} />, {
          data: { "watchlist-companies": [acme] },
        }),
    ],
    ["DiffCard", diff => render(<DiffCard diff={diff} company={acme} />)],
    ["AnalysisPanel", diff => render(<AnalysisPanel diff={diff} />)],
  ];

  it.each(surfaces)("%s marks an unanalyzed change as not analyzed", (_, show) => {
    const html = show(change(null));
    expect(html).toContain("Not analyzed");
    expect(html).not.toContain(LOW_DOT);
  });

  it.each(surfaces)("%s marks a change rated low as low", (_, show) => {
    const html = show(change("low"));
    expect(html).toContain(LOW_DOT);
    expect(html).not.toContain("Not analyzed");
  });
});

describe("Overview page", () => {
  it("names both ratings that its risk tile counts", () => {
    const diffs = [
      change("critical"),
      change("high"),
      change("medium"),
      change(null),
      change("high", 45),
    ];
    const html = render(<DashboardPage />, {
      data: { "overview-diffs": diffs, companies: [acme], "watchlist-companies": [acme] },
    });
    expect(textOf(html)).toContain("High + critical · 30d 2");
  });
});

describe("Diffs page", () => {
  const showPage = (search: string, diffs: DiffDocument[]) =>
    textOf(
      render(<DiffsPage />, {
        search,
        data: { "overview-diffs": diffs, companies: [acme] },
      }),
    );

  it("returns only changes rated low for the low filter", () => {
    const text = showPage("risk=low", [change("low"), change("high"), change(null)]);
    expect(text).toContain("1 of 3 diffs");
    expect(text).toContain("Rated low");
    expect(text).not.toContain("Not analyzed");
  });

  it("says how many changes are not analyzed when none has the chosen rating", () => {
    const text = showPage("risk=low", [change(null), change(null), change("high")]);
    expect(text).toContain("0 of 3 diffs");
    expect(text).toContain("None of the latest 3 changes has this rating. 2 are not analyzed.");
  });

  it("shows unanalyzed changes in the unfiltered list", () => {
    expect(showPage("", [change(null)])).toContain("Not analyzed");
  });
});
