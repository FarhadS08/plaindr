import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { limitedList } from "./_core/limitedList";

describe("limitedList", () => {
  const ids = limitedList(z.string().uuid(), 2);
  const id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

  it("accepts a list up to the limit and checks its items", () => {
    expect(ids.parse([id, id])).toEqual([id, id]);
    expect(ids.parse([])).toEqual([]);
    expect(ids.safeParse([id, "not an id"]).success).toBe(false);
  });

  it("refuses a longer list without looking at its items", () => {
    const check = vi.fn(() => true);
    const list = limitedList(z.string().refine(check), 2);
    expect(list.safeParse(["a", "b", "c"]).success).toBe(false);
    expect(check).not.toHaveBeenCalled();
  });
});
