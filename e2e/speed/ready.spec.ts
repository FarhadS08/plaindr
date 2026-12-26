import type { Locator, Page } from "@playwright/test";
import { fullSizeLibrary } from "../support/library";
import { median, recordMeasurement } from "../support/metrics";
import { expect, test } from "../support/test";

const LOADS = 7;

/** Milliseconds from asking for the page until `content` is on screen. */
async function readyTime(page: Page, path: string, content: Locator) {
  await page.goto(path, { waitUntil: "commit" });
  await content.waitFor();
  return page.evaluate(() => performance.now());
}

async function medianReadyTime(page: Page, path: string, content: Locator) {
  // The first load also warms up the server and the browser.
  await readyTime(page, path, content);
  const times: number[] = [];
  for (let load = 0; load < LOADS; load++) {
    times.push(await readyTime(page, path, content));
  }
  return Math.round(median(times));
}

test.describe("for a visitor", () => {
  test.use({ signedIn: false });

  test("the home page is ready", async ({ page }, testInfo) => {
    const headline = page.getByRole("heading", { level: 1 });
    const value = await medianReadyTime(page, "/", headline);
    recordMeasurement(testInfo, { name: "home_ready_ms", value });
  });
});

test.describe("with as many policies as in production", () => {
  test.use({ library: fullSizeLibrary() });

  test("the policy list is ready", async ({ page }, testInfo) => {
    const titles = page.getByRole("main").getByRole("heading", { level: 3 });
    const value = await medianReadyTime(
      page,
      "/dashboard/policies",
      titles.first()
    );
    await expect(titles).toHaveCount(465);
    recordMeasurement(testInfo, { name: "policies_ready_ms", value });
  });
});
