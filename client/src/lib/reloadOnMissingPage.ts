const KEY = "plaindr:reloaded-for-missing-page";
const PAUSE_MS = 60_000;

type Browser = Pick<
  Window,
  "addEventListener" | "sessionStorage" | "location" | "navigator"
>;

/**
 * A deploy replaces the page files, so a tab opened before it can't load
 * further pages. Reloading gets the new version. If that didn't help within
 * the last minute, the error is shown instead of reloading over and over.
 */
export function reloadOnMissingPage(browser: Browser): void {
  browser.addEventListener("vite:preloadError", event => {
    // Offline, a reload would swap the website for the browser's error page.
    if (!browser.navigator.onLine) return;
    try {
      const last = Number(browser.sessionStorage.getItem(KEY));
      if (Date.now() - last < PAUSE_MS) return;
      browser.sessionStorage.setItem(KEY, String(Date.now()));
    } catch {
      return; // Without storage, a reload could repeat for ever.
    }
    event.preventDefault();
    browser.location.reload();
  });
}

/**
 * While the website reloads, the failed import gives no module. Stay on the
 * loading screen then, rather than show an error for a moment.
 */
export function pageAfterReload<T>(module: T | undefined): T | Promise<T> {
  return module ?? new Promise<T>(() => {});
}
