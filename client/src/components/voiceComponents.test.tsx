/** The voice widgets: session timer, status indicator and waveform. */

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { VoiceAgentStatus } from "@/hooks/useVoiceAgent";
import { AudioWaveform, toBarHeights } from "./AudioWaveform";
import { SessionTimer, formatTime } from "./SessionTimer";
import {
  VoiceActivityBadge,
  VoiceActivityIndicator,
} from "./VoiceActivityIndicator";

describe("formatTime", () => {
  it.each([
    [0, "0:00"],
    [30, "0:30"],
    [60, "1:00"],
    [90, "1:30"],
    [300, "5:00"],
    [645, "10:45"],
    [3600, "1:00:00"],
    [5415, "1:30:15"],
    [7503, "2:05:03"],
  ])("shows %i seconds as %s", (seconds, expected) => {
    expect(formatTime(seconds)).toBe(expected);
  });
});

describe("SessionTimer", () => {
  it("starts at zero while a session runs", () => {
    expect(renderToStaticMarkup(<SessionTimer isActive />)).toContain("0:00");
  });

  it.each(["default", "compact", "badge"] as const)(
    "shows nothing without a session (%s)",
    variant => {
      expect(
        renderToStaticMarkup(<SessionTimer isActive={false} variant={variant} />),
      ).toBe("");
    },
  );
});

describe("VoiceActivityIndicator", () => {
  const statuses: [VoiceAgentStatus, string, boolean][] = [
    ["idle", "Ready", false],
    ["connecting", "Connecting...", true],
    ["thinking", "Thinking...", true],
    ["listening", "Listening...", true],
    ["speaking", "AI Speaking", true],
    ["error", "Error", false],
  ];

  it.each(statuses)("labels %s as %s (pulsing: %s)", (status, label, pulses) => {
    const html = renderToStaticMarkup(<VoiceActivityIndicator status={status} />);
    expect(html).toContain(`>${label}</span>`);
    // The pulse is the only layer stretched over the whole icon.
    expect(html.includes("absolute inset-0")).toBe(pulses);
  });

  it("can leave out the label", () => {
    const html = renderToStaticMarkup(
      <VoiceActivityIndicator status="listening" showLabel={false} />,
    );
    expect(html).not.toContain("Listening...");
  });

  it("shows no badge while idle", () => {
    expect(renderToStaticMarkup(<VoiceActivityBadge status="idle" />)).toBe("");
    expect(
      renderToStaticMarkup(<VoiceActivityBadge status="speaking" />),
    ).toContain("AI Speaking");
  });
});

describe("toBarHeights", () => {
  it("maps silence to the lowest bar and full volume to the highest", () => {
    expect(toBarHeights(new Uint8Array([0, 255]), 2, 4, 40)).toEqual([4, 40]);
    expect(toBarHeights(new Uint8Array([0, 255]), 2, 10, 100)).toEqual([10, 100]);
    expect(toBarHeights(new Uint8Array([51]), 1, 0, 100)).toEqual([20]);
  });

  it("spreads the bars evenly across the frequency data", () => {
    const data = Uint8Array.from({ length: 32 }, (_, i) => i);
    expect(toBarHeights(data, 8, 0, 255)).toEqual([0, 4, 8, 12, 16, 20, 24, 28]);
  });

  it("uses every value when there are as many bars as values", () => {
    const data = Uint8Array.from({ length: 16 }, (_, i) => i);
    expect(toBarHeights(data, 16, 0, 255)).toEqual(Array.from(data));
  });

  it("stays inside the data when there are more bars than values", () => {
    const heights = toBarHeights(new Uint8Array(8).fill(255), 16, 4, 40);
    expect(heights).toEqual(Array(16).fill(40));
  });
});

describe("AudioWaveform", () => {
  it("draws as many bars as asked for", () => {
    const html = renderToStaticMarkup(
      <AudioWaveform isActive={false} barCount={5} />,
    );
    expect(html.match(/rounded-full/g)).toHaveLength(5);
  });
});
