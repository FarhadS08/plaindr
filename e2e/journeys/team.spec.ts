import { TRPCError } from "@trpc/server";
import { reader } from "../support/account";
import { accountApi } from "../support/fakeAccountApi";
import { expect, test } from "../support/test";
import { answerTrpc } from "../support/trpc";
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

test("a conversation that is already gone leaves the list without an error", async ({
  page,
}) => {
  const conversations = [own];
  await joinTeam(page, conversations, {
    delete: () => {
      conversations.length = 0;
      throw new TRPCError({ code: "NOT_FOUND" });
    },
  });
  page.on("dialog", dialog => dialog.accept());
  await page.goto("/dashboard/chat");
  const entry = page.getByRole("button", { name: own.title });
  await entry.hover();
  await page.getByRole("button", { name: "Delete conversation" }).click();
  await expect(entry).toHaveCount(0);
  await expect(page.getByText(/couldn't be deleted/i)).toHaveCount(0);
});

test("an invite is checked again once somebody signs in", async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem("plaindr.auth"));
  // What the database says, which depends on who is asking.
  await page.route("**/api/trpc/**", async route => {
    const signedIn = !!(await route.request().headerValue("authorization"));
    const reply = answerTrpc(route.request(), {
      ...accountApi(),
      invites: {
        peek: () => ({
          found: true,
          organization_name: "Acme",
          role: "member",
          expires_at: "2999-01-01T00:00:00.000Z",
          accepted_at: null,
          email_matches: !signedIn,
        }),
      },
    });
    return reply ? route.fulfill(reply) : route.fallback();
  });
  await page.goto("/invite/abc");
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill(reader.email);
  await page.getByLabel("Password").fill(reader.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL("/invite/abc");
  await expect(
    page.getByRole("heading", { name: "Email mismatch" })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /accept/i })).toHaveCount(0);
});
