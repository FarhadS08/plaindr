import type { Page } from "@playwright/test";
import { reader, readerSession } from "../support/account";
import { SUPABASE_URL } from "../support/addresses";
import { json } from "../support/reply";
import { expect, test } from "../support/test";

test.use({ signedIn: false });

test("the home page introduces Plaindr and leads to sign-in", async ({
  page,
  scanPage,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: /read ai policy/i })
  ).toBeVisible();

  await scrollThrough(page);
  await scanPage();

  await page.getByRole("banner").getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/sign-in");
});

test("sign-in explains what is wrong and then lets the reader in", async ({
  page,
  scanPage,
}) => {
  await page.goto("/sign-in");
  const email = page.getByLabel("Email");
  const password = page.getByLabel("Password");
  const submit = page.getByRole("button", { name: "Sign in" });
  await expect(
    page.getByRole("heading", { name: "Welcome back" })
  ).toBeVisible();
  await scanPage();

  await email.fill("not-an-address");
  await password.fill("wrong");
  await submit.click();
  await expect(page.locator("input:invalid")).toHaveId("email");

  await email.fill(reader.email);
  await submit.click();
  await expect(page.getByRole("alert")).toHaveText("Invalid login credentials");

  await password.fill(reader.password);
  await submit.click();
  await expect(page).toHaveURL("/dashboard");
  await expect(
    page.getByRole("heading", { name: /policy pulse/i })
  ).toBeVisible();
});

test("a confirmation link signs the reader in and leaves a clean address", async ({
  page,
}) => {
  const { user, ...session } = readerSession();
  await page.route(`${SUPABASE_URL}/auth/v1/user`, route =>
    route.fulfill(json(user))
  );
  await page.goto(
    `/#${new URLSearchParams({ ...session, type: "signup" } as never)}`
  );

  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("plaindr.auth")))
    .toContain(reader.email);
  await expect.poll(() => page.evaluate(() => location.href)).toMatch(/\/$/);
});

test("an invite survives creating an account", async ({ page }) => {
  let returnsTo: string | null = null;
  await page.route(`${SUPABASE_URL}/auth/v1/signup*`, route => {
    returnsTo = new URL(route.request().url()).searchParams.get("redirect_to");
    return route.fulfill(json(readerSession().user));
  });
  await page.goto("/sign-in?redirect=/invite/abc");
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill("new@example.test");
  await page.getByLabel("Password").fill("a-made-up-password");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByRole("status")).toContainText("Check your email");
  expect(returnsTo).toBe(new URL("/invite/abc", page.url()).href);
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "/sign-in?redirect=%2Finvite%2Fabc"
  );
});

/** Read down the page: its sections appear once the reader reaches them. */
async function scrollThrough(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const nextFrame = () => new Promise(requestAnimationFrame);
    const step = window.innerHeight / 2;
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo({ top: y, behavior: "instant" });
      await nextFrame();
      await nextFrame();
    }
  });
}
