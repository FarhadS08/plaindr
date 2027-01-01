import { useCallback, useEffect, useRef, useState } from "react";
import {
  VoiceSession,
  type ScreenContent,
  type VoiceStatus,
} from "@/lib/voiceSession";

export type VoiceAgentStatus = VoiceStatus;

export interface UseVoiceAgentOptions {
  /** Active org, so spoken answers can draw on that org's documents. */
  organizationId: string | null;
  /** What the user is looking at, so that "read me that" works. */
  screen: ScreenContent | null;
  /** The agent looks something up: time to write the answer on screen. */
  onLookup: (question: string) => void;
}

export interface UseVoiceAgentReturn {
  status: VoiceAgentStatus;
  isSessionActive: boolean;
  /** The last thing the agent heard the user say. */
  lastHeard: string | null;
  error: string | null;
  /** Start talking, hang up, or give up on connecting. */
  toggleSession: () => void;
  /** Hang up, or give up on connecting. Does nothing without a session. */
  stopSession: () => void;
}

export function useVoiceAgent({
  organizationId,
  screen,
  onLookup,
}: UseVoiceAgentOptions): UseVoiceAgentReturn {
  const [status, setStatus] = useState<VoiceAgentStatus>("idle");
  const [isSessionActive, setIsSessionActive] = useState(false);
  const [lastHeard, setLastHeard] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sessionRef = useRef<VoiceSession | null>(null);
  const onLookupRef = useRef(onLookup);
  useEffect(() => {
    onLookupRef.current = onLookup;
  });

  /** Forget the session, whoever ended it. */
  const settle = useCallback((next: "idle" | "error", message?: string) => {
    sessionRef.current = null;
    setStatus(next);
    setError(message ?? null);
    setIsSessionActive(false);
  }, []);

  const startSession = useCallback(async () => {
    const session = new VoiceSession({
      organizationId,
      onStatus: setStatus,
      onUserText: setLastHeard,
      onLookup: question => onLookupRef.current(question),
      onError: message => settle("error", message),
      onEnded: () => settle("idle"),
    });
    sessionRef.current = session;
    setStatus("connecting");
    setError(null);
    setLastHeard(null);
    try {
      await session.start();
      if (sessionRef.current === session) setIsSessionActive(true);
    } catch (err) {
      if (sessionRef.current !== session) return; // stopped while connecting
      settle(
        "error",
        err instanceof Error ? err.message : "Failed to start voice session"
      );
    }
  }, [organizationId, settle]);

  const stopSession = useCallback(() => {
    if (!sessionRef.current) return;
    sessionRef.current.stop();
    settle("idle");
  }, [settle]);

  const toggleSession = useCallback(() => {
    if (sessionRef.current) stopSession();
    else void startSession();
  }, [startSession, stopSession]);

  useEffect(() => {
    if (isSessionActive && screen) sessionRef.current?.describeScreen(screen);
  }, [isSessionActive, screen]);

  // A session's answers are scoped to the org it started in.
  useEffect(() => stopSession, [organizationId, stopSession]);

  return {
    status,
    isSessionActive,
    lastHeard,
    error,
    toggleSession,
    stopSession,
  };
}
