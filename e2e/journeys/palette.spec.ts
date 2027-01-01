import { fullSizeLibrary } from "../support/library";
import { expect, test } from "../support/test";

const library = fullSizeLibrary();
test.use({ library });

test("the command palette finds everything in the library", async ({
  page,
}) => {
  await page.goto("/dashboard/chat");
  // Nothing listens for the keys until the page is there.
  await expect(page.getByRole("tab", { name: "Text" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByPlaceholder(/search policies/i);
  const companies = page.getByRole("group", { name: /^Companies/ });
  const policies = page.getByRole("group", { name: /^Policies/ });
  await expect(companies.getByRole("option")).toHaveCount(60);
  await expect(policies.getByRole("option")).toHaveCount(80);

  const lastCompany = library.companies.at(-1)!;
  await search.fill(lastCompany.name);
  await expect(
    companies.getByText(lastCompany.name, { exact: true })
  ).toBeVisible();

  const lastPolicy = library.policies.at(-1)!;
  await search.fill(lastPolicy.title);
  await expect(
    policies.getByText(lastPolicy.title, { exact: true })
  ).toBeVisible();
});
