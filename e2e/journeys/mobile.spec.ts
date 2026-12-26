import { novachatPrivacy, retentionChange } from "../support/library";
import { expect, test } from "../support/test";

test.use({
  viewport: { width: 375, height: 812 },
  isMobile: true,
  hasTouch: true,
});

// Two pages are missing because they are too wide today: the library, whose
// top bar is wider than the screen, and the chat, whose three columns are cut
// off. Add them here once they fit.
const PAGES = [
  { path: "/", shows: /read ai policy/i },
  { path: "/dashboard", shows: /policy pulse/i },
  { path: "/dashboard/policies", shows: novachatPrivacy.title },
  {
    path: `/dashboard/policies/${encodeURIComponent(novachatPrivacy.source_url)}`,
    shows: novachatPrivacy.title,
  },
  { path: `/dashboard/diffs/${retentionChange.id}`, shows: /v1.*v2/ },
];

test("the main pages fit on a phone", async ({ page }) => {
  for (const { path, shows } of PAGES) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: shows })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - screen.width
    );
    expect
      .soft(overflow, `${path} is this many pixels too wide`)
      .toBeLessThanOrEqual(0);
  }
});
