import { novachatPrivacy } from "../support/library";
import { expect, test } from "../support/test";

test("a question gets an answer with its sources", async ({
  page,
  scanPage,
}) => {
  const question = "How long does Novachat keep my data?";
  await page.goto("/dashboard/chat");
  await page.getByRole("tab", { name: "Text" }).click();
  await expect(
    page.getByRole("heading", { name: "What would you like to know?" })
  ).toBeVisible();

  await page.getByPlaceholder(/ask about a policy/i).fill(question);
  await page.getByRole("button", { name: "Send" }).click();

  const main = page.getByRole("main");
  await expect(main.getByTitle("Jump to this question")).toContainText(
    question
  );
  await expect(
    main.getByText("Novachat keeps conversations for 30 days")
  ).toBeVisible();
  await expect(main.getByText("1 source", { exact: true })).toBeVisible();
  await expect(
    main.locator(`a[href="${novachatPrivacy.source_url}"]`)
  ).toContainText("Data retention");
  // The answer is saved, so the button to stop it is gone.
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  await scanPage();
});
