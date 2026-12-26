import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import {
  takeQuestionFromAddress,
  useHandedOverQuestion,
} from "./useHandedOverQuestion";

function openAddress(search: string) {
  const replaceState = vi.fn();
  vi.stubGlobal("window", {
    location: { pathname: "/dashboard/chat", search },
    history: { replaceState },
  });
  return replaceState;
}

afterEach(() => vi.unstubAllGlobals());

describe("takeQuestionFromAddress", () => {
  it("returns the question exactly as it was typed and removes it", () => {
    const question = "AT&T 100%25 a+b #1";
    const replaceState = openAddress(
      `?q=${encodeURIComponent(question)}&from=palette`
    );
    expect(takeQuestionFromAddress()).toBe(question);
    expect(replaceState).toHaveBeenCalledWith(
      {},
      "",
      "/dashboard/chat?from=palette"
    );
  });

  it("leaves an address without a question alone", () => {
    const replaceState = openAddress("?from=palette");
    expect(takeQuestionFromAddress()).toBeNull();
    expect(replaceState).not.toHaveBeenCalled();
  });
});

describe("useHandedOverQuestion", () => {
  it("follows the address, so that it works while the chat is open", () => {
    function Chat() {
      useHandedOverQuestion(() => {});
      return null;
    }
    // Wouter calls this hook only for components that follow the query string.
    const searchHook = vi.fn(() => "");
    renderToStaticMarkup(
      <Router searchHook={searchHook}>
        <Chat />
      </Router>
    );
    expect(searchHook).toHaveBeenCalled();
  });
});
