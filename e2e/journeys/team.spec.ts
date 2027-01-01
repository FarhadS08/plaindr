import { expect, test } from "../support/test";
import { colleagues, joinTeam, own } from "./team";

test("the chat opens the reader's own conversation, not a colleague's", async ({
  page,
}) => {
  await joinTeam(page, [colleagues, own]);
  await page.goto("/dashboard/chat");
  const header = page.getByRole("main").locator("section").first();
  await expect(header.getByText(own.title)).toBeVisible();

  await page.getByRole("tab", { name: "Text" }).click();
  await expect(page.getByPlaceholder(/ask about a policy/i)).toBeVisible();
});

test("a colleague's conversation can be read and leads to a new chat", async ({
  page,
}) => {
  await joinTeam(page, [colleagues, own]);
  await page.goto("/dashboard/chat");
  await page.getByRole("button", { name: colleagues.title }).click();

  const note = page.getByText(/a colleague started this conversation/i);
  await expect(note).toBeVisible();
  await expect(page.getByTitle("Jump to this question")).toBeVisible();
  // Neither by voice nor in writing.
  await expect(page.getByText("Press to start voice session")).toHaveCount(0);
  await page.getByRole("tab", { name: "Text" }).click();
  const field = page.getByPlaceholder(/ask about a policy/i);
  await expect(field).toHaveCount(0);

  await note.locator("..").getByRole("button", { name: "New chat" }).click();
  await expect(note).toHaveCount(0);
  await expect(field).toBeFocused();
});

test("a question from the command palette leaves a colleague's conversation", async ({
  page,
}) => {
  await joinTeam(page, [colleagues, own]);
  await page.goto("/dashboard/chat");
  await page.getByRole("button", { name: colleagues.title }).click();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder(/search policies/i).fill("Who sells data?");
  await page.getByText('Ask: "Who sells data?"').click();

  await expect(page.getByPlaceholder(/ask about a policy/i)).toHaveValue(
    "Who sells data?"
  );
  await expect(page.getByTitle("Jump to this question")).toHaveCount(0);
});
