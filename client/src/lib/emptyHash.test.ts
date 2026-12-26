import { expect, it, vi } from "vitest";
import { dropEmptyHash } from "./emptyHash";

function addressAfter(href: string) {
  const replaceState = vi.fn();
  const state = { kept: true };
  dropEmptyHash({
    location: { href },
    history: { state, replaceState },
  } as unknown as Window);
  if (!replaceState.mock.calls.length) return href;
  expect(replaceState.mock.calls[0][0]).toBe(state);
  return replaceState.mock.calls[0][2];
}

it("removes a # with nothing behind it and nothing else", () => {
  expect(addressAfter("https://plaindr.com/#")).toBe("https://plaindr.com/");
  expect(addressAfter("https://plaindr.com/sign-in?next=/a#")).toBe(
    "https://plaindr.com/sign-in?next=/a"
  );
  for (const kept of ["https://plaindr.com/", "https://plaindr.com/#faq"]) {
    expect(addressAfter(kept)).toBe(kept);
  }
});
