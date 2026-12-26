import { describe, expect, it, vi } from "vitest";
import { pageFileFor } from "./appPages";

describe("pageFileFor", () => {
  it.each(["/", "/sign-in", "/sign-up", "/sign-in/"])(
    "doesn't load the dashboard for %s",
    async pathname => {
      const load = vi.fn(async () => {});
      await pageFileFor(pathname, load);
      expect(load).not.toHaveBeenCalled();
    },
  );

  it.each(["/dashboard", "/dashboard/policies", "/invite/abc", "/nothing"])(
    "waits for the file of %s",
    async pathname => {
      const load = vi.fn(async () => {});
      await pageFileFor(pathname, load);
      expect(load).toHaveBeenCalledTimes(1);
    },
  );

  it("waits no longer than half a second", async () => {
    vi.useFakeTimers();
    const done = vi.fn();
    void pageFileFor("/dashboard", () => new Promise(() => {})).then(done);
    await vi.advanceTimersByTimeAsync(499);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
