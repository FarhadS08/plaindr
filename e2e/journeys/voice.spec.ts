import type { Page } from "@playwright/test";
import { expect, test } from "../support/test";
import { colleagues, joinTeam, own } from "./team";

const AGENT_URL = "wss://voice.plaindr.test/agent";

/** A microphone and a voice agent that exist only in the test. */
async function fakeVoice(page: Page) {
  let release = () => {};
  const permission = new Promise<void>(resolve => (release = resolve));
  await page.exposeFunction("microphoneAllowed", () => permission);
  await page.addInitScript(() => {
    const tracks: MediaStreamTrack[] = [];
    Object.assign(window, { microphoneTracks: tracks });
    navigator.mediaDevices.getUserMedia = async () => {
      await (
        window as never as Record<string, () => unknown>
      ).microphoneAllowed();
      const { stream } = new AudioContext().createMediaStreamDestination();
      tracks.push(...stream.getTracks());
      return stream;
    };
  });
  await page.route("**/api/voice/session", route =>
    route.fulfill({ json: { signed_url: AGENT_URL } })
  );
  await page.routeWebSocket(
    url => url.href.startsWith(AGENT_URL),
    socket => {
      socket.onMessage(message => {
        if (!String(message).includes("conversation_initiation")) return;
        socket.send(
          JSON.stringify({
            type: "conversation_initiation_metadata",
            conversation_initiation_metadata_event: {
              conversation_id: "c1",
              agent_output_audio_format: "pcm_16000",
              user_input_audio_format: "pcm_16000",
            },
          })
        );
      });
    }
  );
  return { allowMicrophone: release };
}

/** How often the microphone was opened, and how often it is still open. */
const microphone = (page: Page) =>
  page.evaluate(() => {
    const { microphoneTracks: tracks } = window as never as {
      microphoneTracks: MediaStreamTrack[];
    };
    const open = tracks.filter(track => track.readyState === "live").length;
    return { opened: tracks.length > 0, open };
  });

const startTalking = (page: Page) =>
  page
    .getByText("Start Voice Session")
    .locator("..")
    .getByRole("button")
    .click();

test.describe("a voice session ends when the chat switches to text", () => {
  const switches: [string, (page: Page) => Promise<void>][] = [
    [
      "a suggested question",
      page =>
        page
          .getByRole("button", { name: /^Ask: / })
          .first()
          .click({ position: { x: 4, y: 4 } }),
    ],
    ["the tab", page => page.getByRole("tab", { name: "Text" }).click()],
    [
      "the command palette",
      async page => {
        await page.keyboard.press("ControlOrMeta+k");
        await page.getByPlaceholder(/search policies/i).fill("Who sells data?");
        await page.getByText('Ask: "Who sells data?"').click();
      },
    ],
  ];

  for (const [name, switchToText] of switches) {
    test(`with ${name}`, async ({ page }) => {
      const { allowMicrophone } = await fakeVoice(page);
      allowMicrophone();
      await page.goto("/dashboard/chat");
      await startTalking(page);
      await expect(page.getByText("Press to end session")).toBeVisible();
      expect((await microphone(page)).open).toBeGreaterThan(0);

      await switchToText(page);
      await expect(page.getByPlaceholder(/ask about a policy/i)).toBeVisible();
      await expect
        .poll(() => microphone(page))
        .toEqual({
          opened: true,
          open: 0,
        });

      await page.getByRole("tab", { name: "Voice" }).click();
      await expect(
        page.getByText("Press to start voice session")
      ).toBeVisible();
    });
  }

  test("while it is still connecting", async ({ page }) => {
    const { allowMicrophone } = await fakeVoice(page);
    await page.goto("/dashboard/chat");
    await startTalking(page);
    await expect(page.getByText("Connecting...")).toBeVisible();

    await page.getByRole("tab", { name: "Text" }).click();
    allowMicrophone();
    await expect
      .poll(() => microphone(page))
      .toEqual({
        opened: true,
        open: 0,
      });
    await page.getByRole("tab", { name: "Voice" }).click();
    await expect(page.getByText("Press to start voice session")).toBeVisible();
  });
});

test("a voice session ends in a conversation that can only be read", async ({
  page,
}) => {
  await joinTeam(page, [colleagues, own]);
  const { allowMicrophone } = await fakeVoice(page);
  allowMicrophone();
  await page.goto("/dashboard/chat");
  await startTalking(page);
  await expect(page.getByText("Press to end session")).toBeVisible();

  await page.getByRole("button", { name: colleagues.title }).click();
  await expect.poll(() => microphone(page)).toEqual({ opened: true, open: 0 });
});
