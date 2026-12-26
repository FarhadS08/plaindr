import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reloadOnMissingPage } from "./reloadOnMissingPage";

function fakeBrowser() {
  const events = new EventTarget();
  const stored = new Map<string, string>();
  const reload = vi.fn();
  const browser = {
    addEventListener: events.addEventListener.bind(events),
    sessionStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    },
    location: { reload },
  } as unknown as Window;
  const fail = () => {
    const event = new Event("vite:preloadError", { cancelable: true });
    events.dispatchEvent(event);
    return event;
  };
  return { browser, reload, fail };
}

describe("a page file that is gone after a deploy", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 1_800_000_000_000 }));
  afterEach(() => void vi.useRealTimers());

  it("reloads the website once, then lets the error through", () => {
    const { browser, reload, fail } = fakeBrowser();
    reloadOnMissingPage(browser);

    expect(fail().defaultPrevented).toBe(true);
    expect(fail().defaultPrevented).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads again for a later deploy", () => {
    const { browser, reload, fail } = fakeBrowser();
    reloadOnMissingPage(browser);
    fail();
    vi.advanceTimersByTime(61_000);
    fail();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("doesn't reload when it can't remember that it did", () => {
    const { browser, reload, fail } = fakeBrowser();
    browser.sessionStorage.setItem = () => {
      throw new Error("storage is blocked");
    };
    reloadOnMissingPage(browser);
    expect(fail().defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
