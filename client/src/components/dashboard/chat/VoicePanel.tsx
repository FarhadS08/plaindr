import { VoiceOrbButton } from "@/components/VoiceOrbButton";
import type { UseVoiceAgentReturn } from "@/hooks/useVoiceAgent";
import { EmptyPromptsArea } from "../EmptyPromptsArea";

export function VoiceHero({
  voice,
  onPickPrompt,
}: {
  voice: UseVoiceAgentReturn;
  onPickPrompt: (prompt: string) => void;
}) {
  return (
    <div className="flex flex-col items-center text-center py-10">
      <VoiceOrbButton
        status={voice.status}
        isSessionActive={voice.isSessionActive}
        onClick={voice.toggleSession}
        disabled={voice.status === "connecting"}
        size="lg"
      />
      {voice.status === "error" && (
        <p className="mt-3 text-[12px] text-destructive max-w-sm">
          {voice.error ?? "Couldn't connect to voice. Try text instead."}
        </p>
      )}
      <p className="mt-6 text-[13px] text-muted-foreground max-w-md leading-relaxed mb-6">
        Cited answers from 465 real policies. Each
        <span className="mx-1 inline-block h-4 px-1 rounded border border-border bg-muted font-mono text-[10px] align-middle">
          [N]
        </span>
        in the answer maps to a source on the right rail.
      </p>
      <EmptyPromptsArea onPick={onPickPrompt} />
    </div>
  );
}

export function VoiceBar({ voice }: { voice: UseVoiceAgentReturn }) {
  // Compact voice control that sits where the text input would be
  // once a conversation has started. During an active session, shows
  // the last user utterance as a quoted line above the orb — kills
  // the "did it hear me right?" anxiety without resurrecting the
  // loud status banner we deleted earlier.
  const lastUser = [...voice.transcript]
    .reverse()
    .find(t => t.role === "user");
  const hint =
    voice.status === "connecting"
      ? "Connecting…"
      : voice.status === "listening"
        ? "Listening"
        : voice.status === "speaking"
          ? "Speaking"
          : voice.status === "thinking"
            ? "Thinking…"
            : null;
  return (
    <div className="border-t border-border bg-background">
      <div className="max-w-3xl mx-auto px-4 py-4 md:px-6 md:py-5 flex flex-col items-center gap-3">
        {voice.isSessionActive && lastUser && (
          <div className="w-full max-w-xl rounded-md border border-border bg-muted/30 px-3 py-2">
            <div className="text-[9.5px] font-mono uppercase tracking-[0.14em] text-muted-foreground mb-0.5">
              You said
            </div>
            <div className="text-[12.5px] leading-snug text-foreground/90 italic">
              "{lastUser.content}"
            </div>
          </div>
        )}
        {voice.isSessionActive && !lastUser && hint && (
          <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-muted-foreground">
            {hint}
          </div>
        )}
        {voice.status === "error" && (
          <div className="text-[12px] text-destructive text-center">
            {voice.error ?? "Voice stopped. Try again or switch to text."}
          </div>
        )}
        <VoiceOrbButton
          status={voice.status}
          isSessionActive={voice.isSessionActive}
          onClick={voice.toggleSession}
          disabled={voice.status === "connecting"}
          size="sm"
        />
      </div>
    </div>
  );
}
