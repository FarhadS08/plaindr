import type { Page } from "@playwright/test";
import { reader } from "../support/account";
import { accountApi } from "../support/fakeAccountApi";
import { answerTrpc, type Procedures } from "../support/trpc";

const ORGANIZATION = "00000005-0000-4000-8000-000000000001";

const conversation = (index: number, userId: string, title: string) => ({
  id: `00000006-0000-4000-8000-00000000000${index}`,
  user_id: userId,
  organization_id: ORGANIZATION,
  title,
  created_at: "2026-12-20T10:00:00.000Z",
  updated_at: "2026-12-20T10:00:00.000Z",
});
export const colleagues = conversation(
  1,
  "a-colleague",
  "Retention at Novachat"
);
export const own = conversation(2, reader.id, "Opting out of training");

/** Sign the reader in to an organization with these conversations. */
export async function joinTeam(
  page: Page,
  conversations: ReturnType<typeof conversation>[],
  overrides: Procedures["conversations"] = {}
) {
  const account = accountApi();
  const procedures: Procedures = {
    ...account,
    organizations: {
      ...account.organizations,
      getActive: () => ({ id: ORGANIZATION, name: "Acme" }) as never,
    },
    conversations: {
      ...account.conversations,
      list: () => conversations,
      get: ({ id }) => ({
        conversation: conversations.find(c => c.id === id),
        messages: [
          {
            id: `question-${id}`,
            role: "user",
            content: "How long?",
            created_at: "2026-12-20T10:00:00.000Z",
          },
        ],
      }),
      ...overrides,
    },
  };
  await page.route("**/api/trpc/**", route => {
    const reply = answerTrpc(route.request(), procedures);
    return reply ? route.fulfill(reply) : route.fallback();
  });
}
