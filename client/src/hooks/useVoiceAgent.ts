import { useCallback, useEffect, useRef, useState } from "react";
import { VoiceSession, type VoiceStatus } from "@/lib/voiceSession";

export type VoiceAgentStatus = VoiceStatus;

export interface TranscriptEntry {
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
}

export interface UseVoiceAgentOptions {
  /**
   * Fires once per transcribed user utterance. The ChatWorkspace uses this
   * to drive the normal text pipeline (DB persistence, streamed answer,
   * citations, Fact Grid) alongside the shorter spoken reply: one LLM call
   * for audio, one for visuals.
   */
  onUserTranscript?: (text: string) => void;
  /** Active org, so spoken answers can draw on that org's documents. */
  organizationId?: string | null;
}

export interface UseVoiceAgentReturn {
  status: VoiceAgentStatus;
  isSessionActive: boolean;
  transcript: TranscriptEntry[];
  error: string | null;
  toggleSession: () => Promise<void>;
  clearTranscript: () => void;
}

export function useVoiceAgent({
  onUserTranscript,
  organizationId = null,
}: UseVoiceAgentOptions = {}): UseVoiceAgentReturn {
  const [status, setStatus] = useState<VoiceAgentStatus>("idle");
  const [isSessionActive, setIsSessionActive] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  const sessionRef = useRef<VoiceSession | null>(null);
  const onUserTranscriptRef = useRef(onUserTranscript);

  useEffect(() => {
    onUserTranscriptRef.current = onUserTranscript;
  }, [onUserTranscript]);

  const addEntry = useCallback(
    (role: TranscriptEntry["role"], content: string) => {
      setTranscript(prev => [
        ...prev,
        { role, content, timestamp: new Date() },
      ]);
    },
    []
  );

  const fail = useCallback((message: string) => {
    sessionRef.current = null;
    setError(message);
    setStatus("error");
    setIsSessionActive(false);
  }, []);

  const startSession = useCallback(async () => {
    if (sessionRef.current) return;
    setError(null);
    setStatus("connecting");
    const session = new VoiceSession({
      organizationId,
      onStatus: setStatus,
      onUserText: text => {
        addEntry("user", text);
        onUserTranscriptRef.current?.(text);
      },
      onAssistantText: text => addEntry("assistant", text),
      onError: fail,
      onEnded: () => {
        sessionRef.current = null;
        setStatus("idle");
        setIsSessionActive(false);
      },
    });
    sessionRef.current = session;
    try {
      await session.start();
      if (sessionRef.current !== session) return; // stopped while starting
      setIsSessionActive(true);
    } catch (err) {
      session.stop();
      if (sessionRef.current !== session) return;
      fail(
        err instanceof Error ? err.message : "Failed to start voice session"
      );
    }
  }, [addEntry, fail, organizationId]);

  const stopSession = useCallback(() => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    setStatus("idle");
    setIsSessionActive(false);
  }, []);

  const toggleSession = useCallback(async () => {
    if (isSessionActive) {
      stopSession();
    } else {
      await startSession();
    }
  }, [isSessionActive, startSession, stopSession]);

  const clearTranscript = useCallback(() => setTranscript([]), []);

  // A session's answers are scoped to the org it started in.
  useEffect(() => {
    if (sessionRef.current) stopSession();
  }, [organizationId, stopSession]);

  useEffect(() => () => sessionRef.current?.stop(), []);

  return {
    status,
    isSessionActive,
    transcript,
    error,
    toggleSession,
    clearTranscript,
  };
}
