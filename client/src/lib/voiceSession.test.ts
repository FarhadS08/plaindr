import { beforeEach, describe, expect, it, vi } from "vitest";
import { Conversation } from "@elevenlabs/client";
import { api } from "./api";
import { VoiceSession } from "./voiceSession";

// Real ones need a browser, a microphone and a signed-in user.
vi.mock("@elevenlabs/client", () => ({
  Conversation: { startSession: vi.fn() },
}));
vi.mock("./api", () => ({
  api: { startVoiceSession: vi.fn(), lookUpPolicy: vi.fn() },
}));

type Options = Parameters<typeof Conversation.startSession>[0];

const endSession = vi.fn(async () => {});
const sendContextualUpdate = vi.fn();
const events: string[] = [];

function createSession(organizationId: string | null = null) {
  return new VoiceSession({
    organizationId,
    onStatus: status => events.push(`status:${status}`),
    onUserText: text => events.push(`user:${text}`),
    onLookup: question => events.push(`lookup:${question}`),
    onError: message => events.push(`error:${message}`),
    onEnded: () => events.push("ended"),
  });
}

/** Start a session and return the options ElevenLabs was given. */
async function connect(organizationId: string | null = null) {
  const session = createSession(organizationId);
  await session.start();
  const options = vi.mocked(Conversation.startSession).mock
    .calls[0][0] as Options;
  events.length = 0;
  return { session, options };
}

const lookUp = (options: Options, question: string) =>
  options.clientTools!.lookup_policy({ question });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  events.length = 0;
  vi.mocked(api.startVoiceSession).mockResolvedValue("wss://signed");
  vi.mocked(Conversation.startSession).mockResolvedValue({
    endSession,
    sendContextualUpdate,
  } as unknown as Conversation);
});

describe("connecting", () => {
  it("joins with the signed URL and starts listening", async () => {
    await createSession().start();
    expect(Conversation.startSession).toHaveBeenCalledWith(
      expect.objectContaining({ signedUrl: "wss://signed" })
    );
    expect(events).toEqual(["status:listening"]);
  });

  it("explains a blocked microphone", async () => {
    vi.mocked(Conversation.startSession).mockRejectedValue(
      Object.assign(new Error("denied"), { name: "NotAllowedError" })
    );
    await expect(createSession().start()).rejects.toThrow(
      /microphone permission/i
    );
  });

  it("hides technical details of other failures", async () => {
    vi.mocked(api.startVoiceSession).mockRejectedValue(
      new Error("Plaindr API 503 at /api/voice/session")
    );
    await expect(createSession().start()).rejects.toThrow(
      "Voice is unavailable right now. Try again shortly."
    );
  });

  it("hangs up if the user stops before the connection is ready", async () => {
    let connected = (_: Conversation) => {};
    vi.mocked(Conversation.startSession).mockReturnValue(
      new Promise(resolve => (connected = resolve))
    );
    const session = createSession();
    const starting = session.start();
    await vi.waitFor(() =>
      expect(Conversation.startSession).toHaveBeenCalled()
    );
    session.stop();
    connected({ endSession } as unknown as Conversation);
    await starting;
    expect(endSession).toHaveBeenCalledOnce();
    expect(events).toEqual([]);
  });
});

describe("talking", () => {
  it("reports what the user said, not what the agent says", async () => {
    const { options } = await connect();
    options.onMessage!({ source: "user", role: "user", message: "Hi" });
    options.onMessage!({ source: "ai", role: "agent", message: "Hello" });
    expect(events).toEqual(["user:Hi"]);
  });

  it("ignores the dots ElevenLabs sends when the user stays silent", async () => {
    const { options } = await connect();
    options.onMessage!({ source: "user", role: "user", message: "..." });
    expect(events).toEqual([]);
  });

  it("follows the agent between speaking and listening", async () => {
    const { options } = await connect();
    options.onModeChange!({ mode: "speaking" });
    options.onModeChange!({ mode: "listening" });
    expect(events).toEqual(["status:speaking", "status:listening"]);
  });
});

describe("looking up policies", () => {
  it("answers from the backend within the active organization", async () => {
    vi.mocked(api.lookUpPolicy).mockResolvedValue("Thirty days.");
    const { options } = await connect("org-1");
    expect(await lookUp(options, "Retention?")).toBe("Thirty days.");
    expect(api.lookUpPolicy).toHaveBeenCalledWith("Retention?", "org-1");
  });

  it("shows thinking until the agent starts its answer", async () => {
    vi.mocked(api.lookUpPolicy).mockResolvedValue("Thirty days.");
    const { options } = await connect();
    await lookUp(options, "Retention?");
    expect(events.at(-1)).toBe("status:thinking");
    options.onModeChange!({ mode: "speaking" });
    options.onModeChange!({ mode: "listening" });
    expect(events.slice(-2)).toEqual(["status:speaking", "status:listening"]);
  });

  it("goes back to listening if the user speaks before the answer", async () => {
    vi.mocked(api.lookUpPolicy).mockResolvedValue("Thirty days.");
    const { options } = await connect();
    await lookUp(options, "Retention?");
    options.onMessage!({ source: "user", role: "user", message: "Never mind" });
    expect(events.slice(-2)).toEqual(["status:listening", "user:Never mind"]);
  });

  it("does not get stuck thinking when the agent talks through a lookup", async () => {
    vi.mocked(api.lookUpPolicy).mockResolvedValue("Thirty days.");
    const { options } = await connect();
    options.onModeChange!({ mode: "speaking" });
    await lookUp(options, "Retention?");
    options.onModeChange!({ mode: "listening" });
    expect(events.at(-1)).toBe("status:listening");
  });

  it("gives the agent something safe to say when it fails", async () => {
    vi.mocked(api.lookUpPolicy).mockRejectedValue(
      new Error("Plaindr API 503 at /api/voice/lookup")
    );
    const { options } = await connect();
    const answer = await lookUp(options, "Retention?");
    expect(answer).toMatch(/lookup failed/i);
    expect(answer).not.toContain("503");
  });
});

describe("the written answer next to the spoken one", () => {
  const QUESTION = "Does ChatGPT train on my conversations?";

  it("is requested for lookups only, not for everything the user says", async () => {
    vi.mocked(api.lookUpPolicy).mockResolvedValue("Yes.");
    const { options } = await connect();
    options.onMessage!({ source: "user", role: "user", message: "Mm-hmm." });
    options.onMessage!({ source: "user", role: "user", message: "ChatGPT." });
    await lookUp(options, QUESTION);
    expect(events.filter(event => event.startsWith("lookup:"))).toEqual([
      `lookup:${QUESTION}`,
    ]);
  });

  it("isn't repeated when the agent looks up the same question again", async () => {
    vi.mocked(api.lookUpPolicy).mockResolvedValue("Yes.");
    const { options } = await connect();
    const [first, second] = await Promise.all([
      lookUp(options, QUESTION),
      lookUp(options, ` ${QUESTION.toLowerCase()} `),
    ]);
    expect([first, second]).toEqual(["Yes.", "Yes."]);
    expect(api.lookUpPolicy).toHaveBeenCalledOnce();
    expect(events.filter(event => event.startsWith("lookup:"))).toHaveLength(1);
  });

  it("isn't repeated when a failed lookup is tried again", async () => {
    vi.mocked(api.lookUpPolicy)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce("Yes.");
    const { options } = await connect();
    await lookUp(options, QUESTION);
    expect(await lookUp(options, QUESTION)).toBe("Yes.");
    expect(events.filter(event => event.startsWith("lookup:"))).toHaveLength(1);
  });
});

describe("telling the agent what is on screen", () => {
  const screen = {
    question: "Can I opt out?",
    answer: "## Summary\n**Yes** [Source 1], in settings [Source 2, Source 3].",
  };

  it("passes on the question and the answer without source labels", async () => {
    const { session } = await connect();
    session.describeScreen(screen);
    const [note] = sendContextualUpdate.mock.calls[0];
    expect(note).toContain("Can I opt out?");
    expect(note).toContain("**Yes**, in settings.");
    expect(note).not.toContain("[Source");
  });

  it("says it once per answer", async () => {
    const { session } = await connect();
    session.describeScreen(screen);
    session.describeScreen({ ...screen });
    session.describeScreen({ ...screen, answer: "No." });
    expect(sendContextualUpdate).toHaveBeenCalledTimes(2);
  });

  it("shortens very long answers", async () => {
    const { session } = await connect();
    session.describeScreen({ ...screen, answer: "word ".repeat(5000) });
    expect(sendContextualUpdate.mock.calls[0][0].length).toBeLessThan(6500);
  });

  it("does nothing once the user has hung up", async () => {
    const { session } = await connect();
    session.stop();
    session.describeScreen(screen);
    expect(sendContextualUpdate).not.toHaveBeenCalled();
  });
});

describe("ending", () => {
  it("ends quietly when the agent hangs up", async () => {
    const { options } = await connect();
    options.onDisconnect!({ reason: "agent" } as never);
    expect(events).toEqual(["ended"]);
  });

  it("reports a dropped connection", async () => {
    const { options } = await connect();
    options.onDisconnect!({ reason: "error", message: "1006" } as never);
    expect(events).toEqual(["error:The voice connection was lost. Try again."]);
  });

  it("says nothing more once the user stops", async () => {
    const { session, options } = await connect();
    session.stop();
    options.onDisconnect!({ reason: "user" } as never);
    options.onModeChange!({ mode: "speaking" });
    expect(endSession).toHaveBeenCalledOnce();
    expect(events).toEqual([]);
  });
});
