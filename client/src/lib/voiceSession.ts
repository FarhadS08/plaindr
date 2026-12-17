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
  onAssistantText: (text: string) => void;
  /** The session broke; the message is safe to show. */
  onError: (message: string) => void;
  /** The agent ended the conversation normally. */
  onEnded: () => void;
}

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
          if (this.stopped) return;
          if (source === "user") this.options.onUserText(message);
          else this.options.onAssistantText(message);
        },
        onModeChange: ({ mode }) => {
          this.speaking = mode === "speaking";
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
      return await api.lookUpPolicy(question, this.options.organizationId);
    } catch (error) {
      console.error("[voice] lookup failed:", error);
      return LOOKUP_FAILED;
    } finally {
      this.pendingLookups -= 1;
      this.publishStatus();
    }
  }

  private publishStatus(): void {
    if (this.stopped) return;
    // The agent may say "let me check" while a lookup runs.
    if (this.speaking) this.options.onStatus("speaking");
    else this.options.onStatus(this.pendingLookups ? "thinking" : "listening");
  }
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
