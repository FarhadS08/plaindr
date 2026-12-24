import { Conversation } from "@elevenlabs/client";
import { api } from "./api";

export type VoiceStatus =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "error";

export interface VoiceSessionOptions {
  /** Active org, so spoken answers can draw on that org's documents. */
  organizationId: string | null;
  onStatus: (status: VoiceStatus) => void;
  onUserText: (text: string) => void;
  /** The agent looks something up: time to write the answer on screen. */
  onLookup: (question: string) => void;
  /** The session broke; the message is safe to show. */
  onError: (message: string) => void;
  /** The agent ended the conversation normally. */
  onEnded: () => void;
}

/** The question and answer the user is looking at. */
export interface ScreenContent {
  question: string;
  answer: string;
}

// Enough for a long answer. The agent rereads it with everything the user says.
const MAX_SCREEN_CHARS = 6000;

// Goes to the agent, which tells the user in its own words.
const LOOKUP_FAILED =
  "The policy lookup failed. Tell the user you can't reach the policy library right now and suggest trying again shortly. Don't answer from memory.";

/**
 * One conversation with the ElevenLabs agent, which handles listening,
 * turn-taking and speech. It calls `lookup_policy` here in the browser, so
 * lookups carry the user's own sign-in. The tool's name and its `question`
 * parameter must match the tool configured on the agent.
 */
export class VoiceSession {
  private conversation: Conversation | null = null;
  private stopped = false;
  private speaking = false;
  private pendingLookups = 0;
  /** A lookup is done, but the agent hasn't started its answer. */
  private awaitingAnswer = false;
  /** Lookups by question. The agent repeats one if the user cut in. */
  private readonly lookups = new Map<string, Promise<string>>();
  /** Questions that already have their written answer. */
  private readonly written = new Set<string>();
  private lastScreenNote = "";

  constructor(private readonly options: VoiceSessionOptions) {}

  /** Connect and start listening. Rejects with a message safe to show. */
  async start(): Promise<void> {
    try {
      const signedUrl = await api.startVoiceSession();
      if (this.stopped) return;
      const conversation = await Conversation.startSession({
        signedUrl,
        clientTools: {
          lookup_policy: ({ question }: { question: string }) =>
            this.lookUp(question),
        },
        onMessage: ({ source, message }) => {
          if (this.stopped || source !== "user") return;
          // Silence arrives as "...".
          if (/^[.…\s]*$/.test(message)) return;
          if (this.awaitingAnswer) {
            this.awaitingAnswer = false;
            this.publishStatus();
          }
          this.options.onUserText(message);
        },
        onModeChange: ({ mode }) => {
          this.speaking = mode === "speaking";
          if (this.speaking) this.awaitingAnswer = false;
          this.publishStatus();
        },
        onDisconnect: details => {
          if (this.stopped) return;
          this.stopped = true;
          if (details.reason === "error") {
            console.error("[voice] disconnected:", details.message);
            this.options.onError("The voice connection was lost. Try again.");
          } else {
            this.options.onEnded();
          }
        },
      });
      if (this.stopped) {
        await conversation.endSession();
        return;
      }
      this.conversation = conversation;
      this.publishStatus();
    } catch (error) {
      console.error("[voice] could not start:", error);
      throw new Error(startFailureMessage(error));
    }
  }

  /** Tell the agent what the user sees, so "read me that" works. */
  describeScreen({ question, answer }: ScreenContent): void {
    const note = screenNote(question, answer);
    if (!this.conversation || note === this.lastScreenNote) return;
    this.lastScreenNote = note;
    this.conversation.sendContextualUpdate(note);
  }

  /** Hang up. No callbacks fire afterwards. */
  stop(): void {
    this.stopped = true;
    void this.conversation?.endSession();
    this.conversation = null;
  }

  private async lookUp(question: string): Promise<string> {
    this.pendingLookups += 1;
    this.publishStatus();
    try {
      return await this.findAnswer(question);
    } catch (error) {
      console.error("[voice] lookup failed:", error);
      return LOOKUP_FAILED;
    } finally {
      this.pendingLookups -= 1;
      // Mid-sentence, the answer may follow without a new "speaking" event.
      this.awaitingAnswer = !this.speaking;
      this.publishStatus();
    }
  }

  /** Look a question up once, however often the agent asks it. */
  private findAnswer(question: string): Promise<string> {
    const key = question.trim().toLowerCase();
    const known = this.lookups.get(key);
    if (known) return known;

    if (!this.written.has(key)) {
      this.written.add(key);
      this.options.onLookup(question);
    }
    const lookup = api.lookUpPolicy(question, this.options.organizationId);
    this.lookups.set(key, lookup);
    // A failed lookup may be tried again.
    lookup.catch(() => this.lookups.delete(key));
    return lookup;
  }

  private publishStatus(): void {
    if (this.stopped) return;
    // The agent may say "let me check" while a lookup runs.
    if (this.speaking) this.options.onStatus("speaking");
    else if (this.pendingLookups || this.awaitingAnswer)
      this.options.onStatus("thinking");
    else this.options.onStatus("listening");
  }
}

function screenNote(question: string, answer: string): string {
  // The agent would read "[Source 1]" aloud.
  const text = answer.replace(/\s*\[Source[^\]]*\]/g, "");
  return `The user's screen now shows this written answer to "${question}":\n\n${text.slice(0, MAX_SCREEN_CHARS)}`;
}

function startFailureMessage(error: unknown): string {
  switch ((error as { name?: string } | null)?.name) {
    case "NotAllowedError":
      return "Microphone permission was denied. Enable it in your browser settings and try again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No microphone detected. Plug one in or switch to text mode.";
    default:
      return "Voice is unavailable right now. Try again shortly.";
  }
}
