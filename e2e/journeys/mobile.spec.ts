import { SUPABASE_URL } from "../support/addresses";
import { answer, novachatPrivacy, retentionChange } from "../support/library";
import { expect, test } from "../support/test";

test.use({
  viewport: { width: 375, height: 812 },
  isMobile: true,
  hasTouch: true,
});

const PAGES = [
  { path: "/", shows: /read ai policy/i },
  { path: "/dashboard", shows: /policy pulse/i },
  { path: "/dashboard/policies", shows: novachatPrivacy.title },
  {
    path: `/dashboard/policies/${encodeURIComponent(novachatPrivacy.source_url)}`,
    shows: novachatPrivacy.title,
  },
  { path: "/dashboard/library", shows: /library isn't available/i },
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

test("a citation opens its source on a phone", async ({ page }) => {
  const events = [
    { type: "sources", sources: answer.sources },
    { type: "token", text: "## Retention\nThirty days [Source 1]." },
    { type: "done" },
  ];
  await page.route("**/api/query/stream", route =>
    route.fulfill({
      contentType: "text/event-stream",
      body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""),
    })
  );
  await page.goto("/dashboard/chat");
  await page.getByRole("tab", { name: "Text" }).click();
  await page.getByPlaceholder(/ask about a policy/i).fill("How long?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();

  const citation = page.getByRole("button", { name: "[1]" }).first();
  await citation.tap();
  const panel = page.getByRole("dialog", { name: "Sources" });
  await expect(
    panel.locator(`a[href="${novachatPrivacy.source_url}"]`)
  ).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(citation).toBeFocused();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - screen.width
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the buttons of a saved conversation can be seen on a phone", async ({
  page,
}) => {
  const now = new Date().toISOString();
  const conversation = { id: "c1", title: "Retention", updated_at: now };
  await page.route(`${SUPABASE_URL}/rest/v1/conversations?*`, route =>
    route.fulfill({ json: [conversation] })
  );
  await page.route("**/api/trpc/tags.*", route =>
    route.fulfill({ json: [{ result: { data: { json: [] } } }] })
  );
  await page.goto("/history");
  await page.getByRole("button", { name: "Open conversations" }).tap();

  const actions = page
    .getByRole("button", { name: "Edit title" })
    .locator("..");
  await expect(actions).toHaveCSS("opacity", "1");
  await expect(actions).toHaveCSS("pointer-events", "auto");
});

test("the title of the open conversation can be edited on a phone", async ({
  page,
}) => {
  const now = new Date().toISOString();
  const conversation = {
    id: "00000006-0000-4000-8000-000000000001",
    title: "Retention",
    created_at: now,
    updated_at: now,
  };
  await page.route(`${SUPABASE_URL}/rest/v1/conversations?*`, route => {
    const { searchParams } = new URL(route.request().url());
    const isOne = searchParams.has("id");
    return route.fulfill({ json: isOne ? conversation : [conversation] });
  });
  await page.route(`${SUPABASE_URL}/rest/v1/messages?*`, route =>
    route.fulfill({ json: [] })
  );
  await page.route("**/api/trpc/tags.*", route => {
    const calls = route.request().url().split("?")[0].split(",");
    return route.fulfill({
      json: calls.map(() => ({ result: { data: { json: [] } } })),
    });
  });
  await page.route("**/api/trpc/conversations.updateTitle*", route =>
    route.fulfill({ json: [{ result: { data: { json: { success: true } } } }] })
  );
  await page.goto("/history");
  await page.getByRole("button", { name: "Open conversations" }).tap();
  await page.getByRole("button", { name: /^Retention/ }).tap();

  const header = page.locator("main header");
  await header.getByRole("button", { name: "Edit title" }).tap();
  const field = header.getByRole("textbox", { name: "Title" });
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport();
  await field.fill("Deletion");
  await field.press("Enter");
  await expect(header.getByRole("heading", { name: "Deletion" })).toBeVisible();
});
