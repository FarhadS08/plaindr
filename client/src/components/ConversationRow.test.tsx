import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConversationRow } from "./ConversationRow";

function render(props: Partial<ComponentProps<typeof ConversationRow>> = {}) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <ConversationRow
        title="Data retention"
        date="Yesterday"
        isOpen={false}
        isChecked={null}
        isRegenerating={false}
        onClick={() => {}}
        onEdit={() => {}}
        onRegenerate={() => {}}
        onDelete={() => {}}
        {...props}
      />
    </TooltipProvider>
  );
}

/** The button that contains the title, which the keyboard can reach. */
function titleButton(html: string): string | undefined {
  return html
    .match(/<button[^>]*>.*?<\/button>/g)
    ?.find(button => button.includes("Data retention"));
}

describe("ConversationRow", () => {
  it("opens with a real button", () => {
    const button = titleButton(render());
    expect(button).toBeDefined();
    expect(button).not.toContain("aria-pressed");
    // Block elements and other buttons aren't allowed inside a button.
    expect(button).not.toMatch(/<(div|p)\b|<button.*<button/);
  });

  it("tells whether it is selected while several are being selected", () => {
    expect(titleButton(render({ isChecked: true }))).toContain(
      'aria-pressed="true"'
    );
    expect(titleButton(render({ isChecked: false }))).toContain(
      'aria-pressed="false"'
    );
  });

  it("keeps the title field out of the button", () => {
    const html = render({ titleEditor: <input name="title" /> });
    expect(html).toContain('name="title"');
    expect(html).not.toContain("<button");
  });

  it("names its actions and shows them when they have the focus", () => {
    const html = render();
    for (const label of [
      "Edit title",
      "Regenerate AI title",
      "Delete conversation",
    ]) {
      expect(html).toContain(`aria-label="${label}"`);
    }
    expect(html).toContain("group-focus-within:opacity-100");
  });

  it("shows its actions on touch screens, where nothing can hover", () => {
    expect(render()).toContain("touch:opacity-100");
  });

  it("lets no tap reach its actions while they are hidden", () => {
    const html = render();
    expect(html).toMatch(/\bopacity-0 pointer-events-none\b/);
    for (const shown of ["touch", "group-hover", "group-focus-within"]) {
      expect(html).toContain(`${shown}:pointer-events-auto`);
    }
  });
});
