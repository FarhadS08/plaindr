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
});
