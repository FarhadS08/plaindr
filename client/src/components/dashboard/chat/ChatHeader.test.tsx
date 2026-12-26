/** On small screens the side columns are hidden, so the header opens them. */

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatHeader } from "./ChatHeader";

const html = renderToStaticMarkup(
  <ChatHeader
    title="Data retention"
    mode="text"
    onModeChange={() => {}}
    fullscreen={false}
    onFullscreenChange={() => {}}
    onOpenHistory={() => {}}
    onNew={() => {}}
    onOpenSources={() => {}}
  />
);

function classesOf(label: string): string[] {
  const button = html
    .match(/<button[^>]*>/g)
    ?.find(tag => tag.includes(`aria-label="${label}"`));
  return button?.match(/class="([^"]*)"/)?.[1].split(" ") ?? [];
}

describe("ChatHeader", () => {
  it("offers the history and a new chat until the history column fits", () => {
    expect(classesOf("History")).toContain("lg:hidden");
    expect(classesOf("New chat")).toContain("lg:hidden");
  });

  it("offers the sources until their column fits", () => {
    expect(classesOf("Sources")).toContain("xl:hidden");
  });
});
