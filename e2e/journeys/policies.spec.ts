import {
  novachatPrivacy,
  pixelforgeTerms,
  retentionChange,
} from "../support/library";
import { expect, test } from "../support/test";

test("the overview sums up recent changes", async ({ page, scanPage }) => {
  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: /policy pulse/i })
  ).toBeVisible();
  const main = page.getByRole("main");
  await expect(main.getByText("Your watchlist")).toBeVisible();
  await expect(main.getByText("High + critical · 30d")).toBeVisible();
  await scanPage();
});

test("the policy list can be filtered by text and by type", async ({
  page,
  scanPage,
}) => {
  await page.goto("/dashboard/policies");
  const titles = page.getByRole("main").getByRole("heading", { level: 3 });
  await expect(titles).toHaveCount(4);
  await scanPage();

  const filter = page.getByPlaceholder(/filter by title/i);
  await filter.fill("novachat");
  await expect(titles).toHaveCount(2);

  await page.getByRole("button", { name: "Privacy Policy" }).click();
  await expect(titles).toHaveText([novachatPrivacy.title]);

  await filter.fill("no such policy");
  await expect(page.getByText("Nothing matches that filter.")).toBeVisible();
});

test("a policy opens from the list with its text and history", async ({
  page,
  scanPage,
}) => {
  await page.goto("/dashboard/policies");
  await page
    .getByRole("main")
    .getByRole("link", { name: novachatPrivacy.title })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: novachatPrivacy.title })
  ).toBeVisible();
  await expect(page.getByRole("article")).toContainText(
    "We keep conversations for 30 days"
  );
  await expect(
    page.getByRole("main").getByRole("link", { name: /v1.*v2/ })
  ).toBeVisible();
  await scanPage();
});

test("a recent change opens with its analysis", async ({ page, scanPage }) => {
  await page.goto("/dashboard");
  await page
    .locator(`a[href="/dashboard/diffs/${retentionChange.id}"]`)
    .click();
  const main = page.getByRole("main");
  await expect(main.getByText(retentionChange.analysis!.summary)).toBeVisible();
  await expect(main.getByText("High risk")).toBeVisible();
  await expect(
    main.getByText("We keep conversations for 7 days.")
  ).toBeVisible();
  await scanPage();
});

test("the search palette works with the keyboard alone", async ({
  page,
  scanPage,
}) => {
  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: /policy pulse/i })
  ).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog");
  const option = palette.getByRole("option", { name: pixelforgeTerms.title });
  await expect(option).toBeVisible();
  await scanPage();

  await page.keyboard.type("pixelforge terms");
  // The first suggestion is always to ask Plaindr.
  await page.keyboard.press("ArrowDown");
  await expect(option).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");

  await expect(palette).toBeHidden();
  await expect(
    page.getByRole("heading", { level: 1, name: pixelforgeTerms.title })
  ).toBeVisible();
});

test("the library says that it is switched off", async ({ page, scanPage }) => {
  await page.goto("/dashboard/library");
  await expect(
    page.getByRole("heading", { name: "The library isn't available yet" })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeHidden();
  await scanPage();
});
