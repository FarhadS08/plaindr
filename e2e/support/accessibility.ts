import AxeBuilder from "@axe-core/playwright";
import type { Page, TestInfo } from "@playwright/test";
import { recordMeasurement } from "./metrics";

/**
 * Count the elements on the page with a serious or critical accessibility
 * problem. The number is compared between builds, so it never fails a test.
 */
export async function scanAccessibility(
  page: Page,
  testInfo: TestInfo
): Promise<void> {
  await animationsFinished(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  const grave = violations.filter(
    ({ impact }) => impact === "serious" || impact === "critical"
  );
  await testInfo.attach("accessibility", {
    contentType: "application/json",
    body: JSON.stringify(
      grave.map(({ id, impact, nodes }) => ({
        id,
        impact,
        elements: nodes.map(node => node.target.join(" ")),
      })),
      null,
      2
    ),
  });
  recordMeasurement(testInfo, {
    name: "accessibility_violations",
    value: grave.reduce((total, { nodes }) => total + nodes.length, 0),
  });
}

/** Text that is still fading in has too little contrast, but not for long. */
async function animationsFinished(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const isEndless = (animation: Animation) =>
      animation.effect?.getComputedTiming().endTime === Infinity;
    const isMoving = document
      .getAnimations()
      .some(a => a.playState === "running" && !isEndless(a));
    const isFading = Array.from(
      document.querySelectorAll<HTMLElement>("[style*='opacity']")
    ).some(
      element =>
        element.checkVisibility() &&
        element.innerText?.trim() &&
        element.style.opacity !== "1"
    );
    return !isMoving && !isFading;
  });
}
