import { expect, test as base } from "@playwright/test";
import { readerSession } from "./account";
import { scanAccessibility } from "./accessibility";
import { smallLibrary, type Library } from "./library";
import { recordMeasurement } from "./metrics";
import { fakeNetwork } from "./network";

interface Options {
  signedIn: boolean;
  library: Library;
}

interface Fixtures {
  /** Count the accessibility problems of the page as it is now. */
  scanPage: () => Promise<void>;
}

/** Playwright's `test`, with a faked network and a signed-in reader. */
export const test = base.extend<Options & Fixtures>({
  signedIn: [true, { option: true }],
  library: [smallLibrary, { option: true }],

  context: async ({ context, signedIn, library }, use, testInfo) => {
    const unexpectedRequests = await fakeNetwork(context, library);
    if (signedIn) {
      await context.addInitScript(session => {
        // The script also runs on the blank first page, which has no storage.
        if (location.protocol === "about:") return;
        localStorage.setItem("plaindr.auth", session);
      }, JSON.stringify(readerSession()));
    }
    const pageErrors: string[] = [];
    context.on("weberror", error => pageErrors.push(String(error.error())));

    await use(context);

    recordMeasurement(testInfo, {
      name: "page_errors",
      value: pageErrors.length,
    });
    if (pageErrors.length > 0) {
      await testInfo.attach("page errors", { body: pageErrors.join("\n") });
    }
    expect(unexpectedRequests, "requests without a fake answer").toEqual([]);
  },

  scanPage: async ({ page }, use, testInfo) => {
    await use(() => scanAccessibility(page, testInfo));
  },
});

export { expect };
