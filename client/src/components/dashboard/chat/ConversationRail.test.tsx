import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ConversationRail } from "./ConversationRail";

const conversation = (id: string, userId: string) => ({
  id,
  user_id: userId,
  title: `Chat of ${userId}`,
  updated_at: "2026-12-21",
});

it("offers to delete only the user's own conversations", () => {
  const html = renderToStaticMarkup(
    <ConversationRail
      conversations={[
        conversation("c1", "me"),
        conversation("c2", "colleague"),
      ]}
      userId="me"
      isLoading={false}
      activeId={null}
      onNew={() => {}}
      onSelect={() => {}}
      onDelete={() => {}}
    />
  );
  const [, own, colleagues] = html.split(/Chat of /);
  expect(own).toContain('aria-label="Delete conversation"');
  expect(colleagues).not.toContain('aria-label="Delete conversation"');
});
