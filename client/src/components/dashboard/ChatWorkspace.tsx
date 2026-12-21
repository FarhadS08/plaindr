import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import {
  ArrowUp,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Square,
  X,
} from "lucide-react";
import { useVoiceAgent } from "@/hooks/useVoiceAgent";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Kbd } from "@/components/ui/kbd";
import { trpc } from "@/lib/trpc";
import { useActiveOrgId } from "@/_core/hooks/useActiveOrg";
import { api, MAX_QUESTION_CHARS, type QuerySource } from "@/lib/api";
import { formatProfileContext } from "@/lib/profileContext";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { lastCitationIndex } from "./AnswerCard";
import { ConversationItem } from "./chat/ConversationItem";
import { EmptyState } from "./chat/EmptyState";
import { MessageRow } from "./chat/MessageRow";
import { ModeToggle } from "./chat/ModeToggle";
import { SourcesRail } from "./chat/SourcesRail";
import type { Message } from "./chat/types";
import { VoiceBar, VoiceHero } from "./chat/VoicePanel";

/* ─────────────────────────────────────────────────────────────
 * ChatWorkspace — the Plaindr cockpit.
 *
 *   ┌──────────┬────────────────────────────┬─────────────────────┐
 *   │ History  │ Conversation               │ Sources panel       │
 *   │ (240px)  │ (flex, scrollable)         │ (340px)             │
 *   └──────────┴────────────────────────────┴─────────────────────┘
 *
 * Goals:
 *   - Full-bleed height, each rail scrolls independently.
 *   - Answer citations talk to the sources rail (scroll + highlight).
 *   - Live streaming status visible at all times in the right rail.
 *   - Works as both embedded view and full-screen overlay.
 *   - Keyboard-first: ⌘Enter submit, Esc exit overlay. (⌘K opens
 *     the global command palette — that's the one way to search.)
 * ───────────────────────────────────────────────────────────── */

// Streaming is an OVERLAY on a real DB row. We create the assistant
// message up front with empty content, then fill `text` + `sources` in
// state as tokens arrive. On done we write them back to the DB in a
// single `messages.update` and flip to idle — no synthetic messages, no
// localStorage, one source of truth.
type StreamState =
  | { kind: "idle" }
  | {
      kind: "active";
      assistantMessageId: string;
      text: string;
      sources: QuerySource[];
    };

export function ChatWorkspace() {
  const utils = trpc.useUtils();
  const organizationId = useActiveOrgId();
  const conversationsQuery = trpc.conversations.list.useQuery({
    organization_id: organizationId,
  });
  const createConversation = trpc.conversations.create.useMutation();
  const addMessage = trpc.messages.add.useMutation();
  const updateMessage = trpc.messages.update.useMutation();
  const deleteMessage = trpc.messages.delete.useMutation();
  const generateTitle = trpc.conversations.generateTitle.useMutation();
  const deleteConversation = trpc.conversations.delete.useMutation();

  // Organization profile — prepended invisibly to queries so that
  // "which tool fits my org?" or "is X HIPAA compliant for us?" use
  // the user's actual constraints. Stored message content stays
  // clean (original question); only the LLM sees the augmented form.
  const { data: profile } = trpc.profiles.get.useQuery();

  const [activeId, setActiveId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [stream, setStream] = useState<StreamState>({ kind: "idle" });
  const [fullscreen, setFullscreen] = useState(false);
  const [hoveredCitation, setHoveredCitation] = useState<number | null>(null);
  const [highlightedCitation, setHighlightedCitation] = useState<number | null>(
    null,
  );
  // True on first render — lets us auto-pick the newest conversation only
  // once. After the user clicks "New chat" or an item, we respect their choice.
  const hasInitiallySelectedRef = useRef(false);

  // Voice transcripts route through submitQuestion so every spoken
  // question is persisted, answered with Sonnet (Fact Grid + citations),
  // and shown in the feed — identical to a typed question. A shorter
  // spoken reply is generated and read aloud in parallel.
  // A ref keeps the callback stable across renders while letting us
  // reach the latest submitQuestion closure.
  const submitQuestionRef = useRef<(q: string) => Promise<void>>(async () => {});
  // Conversation moves faster than the on-screen answers, so spoken
  // questions wait their turn here instead of being dropped.
  const [voiceQuestions, setVoiceQuestions] = useState<string[]>([]);
  const [answeringVoiceQuestion, setAnsweringVoiceQuestion] = useState(false);
  const voice = useVoiceAgent({
    onUserTranscript: text => setVoiceQuestions(queue => [...queue, text]),
    organizationId,
  });
  // Voice-first by default. Users flip to text; the mode persists for
  // the lifetime of the component (no localStorage — a session pref).
  const [mode, setMode] = useState<"voice" | "text">("voice");

  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const centerScrollRef = useRef<HTMLDivElement | null>(null);
  const sourceRefs = useRef<Map<number, HTMLElement>>(new Map());

  // Pick newest conversation ONCE on first successful load. After that,
  // respect whatever the user chose (including null from "New chat").
  useEffect(() => {
    if (hasInitiallySelectedRef.current) return;
    if (!conversationsQuery.data) return;
    hasInitiallySelectedRef.current = true;
    if (conversationsQuery.data.length > 0 && !activeId) {
      setActiveId(conversationsQuery.data[0].id);
    }
  }, [conversationsQuery.data, activeId]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Switching organization changes the conversation scope. Drop the
  // selected conversation (and any in-flight stream) so new messages
  // can't land in the previous scope's thread, then let the auto-pick
  // above choose the newest conversation in the new scope.
  const prevOrgIdRef = useRef(organizationId);
  useEffect(() => {
    if (prevOrgIdRef.current === organizationId) return;
    prevOrgIdRef.current = organizationId;
    abortRef.current?.abort();
    setActiveId(null);
    setStream({ kind: "idle" });
    setHighlightedCitation(null);
    setHoveredCitation(null);
    hasInitiallySelectedRef.current = false;
  }, [organizationId]);

  // Prefill from ?q= — the command palette hands off to this page with
  // the user's query in the URL. Consume it once, flip to text mode,
  // and strip it from the URL so a refresh doesn't re-apply.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q");
    if (!q) return;
    setMode("text");
    setQuestion(q);
    params.delete("q");
    const next =
      window.location.pathname +
      (params.toString() ? `?${params.toString()}` : "");
    window.history.replaceState({}, "", next);
    requestAnimationFrame(() => textareaRef.current?.focus());
    // Intentionally empty deps — run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const messagesQuery = trpc.conversations.get.useQuery(
    { id: activeId ?? "" },
    { enabled: !!activeId },
  );

  const isStreaming = stream.kind === "active";

  /* ───── citation interaction ───── */

  const flashCitation = useCallback((index: number) => {
    setHighlightedCitation(index);
    const el = sourceRefs.current.get(index);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => {
      setHighlightedCitation(prev => (prev === index ? null : prev));
    }, 1600);
  }, []);

  const citationCtx = useMemo(
    () => ({
      onCitationClick: flashCitation,
      onCitationHover: (idx: number | null) => setHoveredCitation(idx),
    }),
    [flashCitation],
  );

  /* ───── submit ─────
   * 1. Make sure we have a conversation.
   * 2. Persist the user message.
   * 3. Persist an empty assistant shell — this is the real DB row that
   *    the streamed answer "lives in" via an overlay in state.
   * 4. Start the stream. Tokens/sources accumulate in state keyed to the
   *    shell's id.
   * 5. On done: one `messages.update` with final content + sources.
   *    On empty/error: delete the shell so no ghost row remains.
   */
  // Keep the voice-transcript callback pointed at the latest closure.
  useEffect(() => {
    submitQuestionRef.current = submitQuestion;
  });

  useEffect(() => {
    if (isStreaming || answeringVoiceQuestion || voiceQuestions.length === 0) {
      return;
    }
    setAnsweringVoiceQuestion(true);
    setVoiceQuestions(queue => queue.slice(1));
    void submitQuestionRef
      .current(voiceQuestions[0])
      .finally(() => setAnsweringVoiceQuestion(false));
  }, [isStreaming, answeringVoiceQuestion, voiceQuestions]);

  async function submit() {
    const trimmed = question.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_QUESTION_CHARS) {
      toast.error(
        `Questions are limited to ${MAX_QUESTION_CHARS} characters (yours has ${trimmed.length}).`,
      );
      return;
    }
    setQuestion("");
    await submitQuestion(trimmed);
  }

  /**
   * Run the full answer pipeline for an explicit question string.
   * Voice mode drives this via onUserTranscript, so every spoken
   * question gets persisted and rendered identically to a typed one —
   * same DB rows, same Fact Grid, same citations. The spoken reply
   * is the audio channel; this is the visual channel.
   */
  async function submitQuestion(rawQuestion: string) {
    const trimmed = rawQuestion.trim();
    if (!trimmed || isStreaming) return;
    if (trimmed.length > MAX_QUESTION_CHARS) {
      toast.error(
        `Questions are limited to ${MAX_QUESTION_CHARS} characters (yours has ${trimmed.length}).`,
      );
      return;
    }

    let conversationId: string;
    let freshConversation = false;
    if (activeId) {
      conversationId = activeId;
    } else {
      const conv = await createConversation.mutateAsync({
        title: trimmed.slice(0, 60),
        organization_id: organizationId,
      });
      conversationId = conv.id;
      setActiveId(conversationId);
      freshConversation = true;
    }

    await addMessage.mutateAsync({
      conversationId,
      role: "user",
      content: trimmed,
    });
    const shell = await addMessage.mutateAsync({
      conversationId,
      role: "assistant",
      content: "",
    });
    await utils.conversations.get.invalidate({ id: conversationId });

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStream({
      kind: "active",
      assistantMessageId: shell.id,
      text: "",
      sources: [],
    });

    let finalText = "";
    let finalSources: QuerySource[] = [];

    // Prepend the user's profile context only when there's anything
    // worth saying — keeps queries from unnecessary orgs clean. The
    // backend caps `question` at MAX_QUESTION_CHARS, so the context is
    // trimmed (or dropped) to fit; the user's question is never cut.
    const profileContext = formatProfileContext(profile);
    const contextBudget = MAX_QUESTION_CHARS - trimmed.length - 2; // "\n\n"
    const fittedContext =
      profileContext && contextBudget >= 40
        ? profileContext.length <= contextBudget
          ? profileContext
          : `${profileContext.slice(0, contextBudget - 2).trimEnd()}…]`
        : "";
    const augmentedQuestion = fittedContext
      ? `${fittedContext}\n\n${trimmed}`
      : trimmed;

    await api.streamQuery(
      { question: augmentedQuestion, organization_id: organizationId },
      {
        signal: controller.signal,
        onSources: sources => {
          finalSources = sources;
          setStream(prev =>
            prev.kind === "active" ? { ...prev, sources } : prev,
          );
        },
        onToken: token => {
          finalText += token;
          setStream(prev =>
            prev.kind === "active"
              ? { ...prev, text: prev.text + token }
              : prev,
          );
        },
        onDone: async () => {
          await finishStream(shell.id, finalText, finalSources, {
            conversationId,
            freshConversation,
          });
        },
        onError: async err => {
          console.error("[chat] stream error", err);
          await finishStream(shell.id, finalText, finalSources, {
            conversationId,
            freshConversation,
            error:
              err instanceof Error && err.message
                ? err.message
                : "Something went wrong while answering.",
          });
        },
      },
    );
  }

  /** Commit the streamed answer to the DB (or drop the empty shell). */
  async function finishStream(
    shellId: string,
    text: string,
    sources: QuerySource[],
    opts: {
      conversationId: string;
      freshConversation: boolean;
      error?: string;
    },
  ) {
    // Never fail silently: the user's question is persisted either way,
    // so tell them why no (or only a partial) answer came back.
    if (opts.error) {
      toast.error(
        text.trim()
          ? `The answer was cut short: ${opts.error}`
          : `Couldn't get an answer: ${opts.error}`,
      );
    } else if (!text.trim()) {
      toast.error("Couldn't get an answer — the service returned nothing. Please try again.");
    }
    try {
      if (text.trim()) {
        await updateMessage.mutateAsync({
          id: shellId,
          content: text,
          sources,
        });
      } else {
        // Stream produced nothing — remove the empty shell so the
        // conversation doesn't have a ghost message.
        await deleteMessage.mutateAsync({ id: shellId });
      }
      await utils.conversations.get.invalidate({ id: opts.conversationId });
      await utils.conversations.list.invalidate();
      setStream({ kind: "idle" });
      if (opts.freshConversation) {
        try {
          await generateTitle.mutateAsync({ id: opts.conversationId });
          await utils.conversations.list.invalidate();
        } catch {
          /* non-fatal */
        }
      }
    } catch (err) {
      // DB write failed. Keep the overlay up so the user still sees
      // their answer — flipping to idle here would blank the screen.
      console.error("[chat] failed to finalize assistant message", err);
    }
  }

  function newChat() {
    abortRef.current?.abort();
    setActiveId(null);
    setStream({ kind: "idle" });
    setHighlightedCitation(null);
    setHoveredCitation(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  /* ───── keyboard shortcuts ───── */

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const meta = e.metaKey || e.ctrlKey;
      // ⌘K belongs to the global CommandPalette now — don't steal it
      // to focus the textarea. The palette's "Ask Plaindr" row is the
      // canonical path back here.
      if (meta && e.key === "Enter") {
        e.preventDefault();
        submit();
        return;
      }
      if (e.key === "Escape" && fullscreen) {
        e.preventDefault();
        setFullscreen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // submit intentionally not in deps – using refs/state via closures is fine here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullscreen, question, isStreaming, activeId]);

  /* ───── derived ───── */

  const messages: Message[] = useMemo(() => {
    const raw = (messagesQuery.data?.messages ?? []) as Message[];
    if (stream.kind !== "active") return raw;
    // Overlay the in-flight answer onto the real assistant shell row.
    // One source of truth: the DB provides id/role/created_at, the
    // stream state provides live content + sources.
    return raw.map(m =>
      m.id === stream.assistantMessageId
        ? { ...m, content: stream.text, sources: stream.sources }
        : m,
    );
  }, [messagesQuery.data, stream]);

  // Current answer being "read" for the sources panel.
  const focusedAnswer = useMemo(() => {
    if (stream.kind === "active") {
      return { text: stream.text, sources: stream.sources };
    }
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.role === "assistant" && m.sources && m.sources.length > 0) {
        return { text: m.content, sources: m.sources };
      }
    }
    return { text: "", sources: [] as QuerySource[] };
  }, [stream, messages]);

  // Last source that was cited in the streaming text (for the live
  // highlight halo on the right rail).
  const lastCited = useMemo(() => {
    if (stream.kind !== "active") return null;
    return lastCitationIndex(stream.text);
  }, [stream]);

  // Auto-scroll the center pane as new tokens arrive.
  useEffect(() => {
    if (stream.kind !== "active") return;
    const el = centerScrollRef.current;
    if (!el) return;
    // Only auto-scroll when we're near the bottom so we don't steal
    // scroll from the user if they've scrolled up to re-read.
    const distanceToBottom =
      el.scrollHeight - (el.scrollTop + el.clientHeight);
    if (distanceToBottom < 120) {
      el.scrollTop = el.scrollHeight;
    }
  }, [stream]);

  /* ───── render ───── */

  const workspace = (
    <div
      className={cn(
        "grid grid-cols-[220px_minmax(0,1fr)_360px] xl:grid-cols-[240px_minmax(0,1fr)_400px] 2xl:grid-cols-[260px_minmax(0,1fr)_440px] h-full w-full bg-background overflow-hidden",
        fullscreen && "fixed inset-0 z-[60]",
      )}
    >
      {/* ──── left rail: conversations ──── */}
      <aside className="flex flex-col min-h-0 border-r border-border bg-muted/20">
        <div className="h-11 px-3 flex items-center justify-between border-b border-border">
          <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">
            History
          </span>
          <span className="text-[10px] font-mono text-muted-foreground/70">
            {conversationsQuery.data?.length ?? 0}
          </span>
        </div>
        <div className="p-2 border-b border-border">
          <Button
            variant="outline"
            size="sm"
            onClick={newChat}
            className="w-full gap-2 h-8 justify-start text-[12px] font-medium"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            New chat
          </Button>
        </div>
        <ScrollArea className="flex-1 min-h-0">
          {conversationsQuery.isLoading && (
            <div className="p-2 space-y-1.5">
              {[0, 1, 2].map(i => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          )}
          {conversationsQuery.data?.length === 0 && (
            <p className="px-3 py-4 text-[11px] text-muted-foreground">
              No chats yet. Ask below to start.
            </p>
          )}
          <div className="py-1">
            {conversationsQuery.data?.map(c => (
              <ConversationItem
                key={c.id}
                title={c.title}
                updatedAt={c.updated_at}
                active={c.id === activeId}
                onClick={() => {
                  setActiveId(c.id);
                  setHighlightedCitation(null);
                  setHoveredCitation(null);
                }}
                onDelete={async () => {
                  if (!window.confirm(`Delete "${c.title}"? This cannot be undone.`)) return;
                  try {
                    await deleteConversation.mutateAsync({ id: c.id });
                    if (c.id === activeId) setActiveId(null);
                    await utils.conversations.list.invalidate();
                  } catch {
                    /* non-fatal */
                  }
                }}
              />
            ))}
          </div>
        </ScrollArea>
      </aside>

      {/* ──── center pane: conversation ──── */}
      <section className="flex flex-col min-h-0 border-r border-border">
        <div className="h-11 px-4 flex items-center justify-between border-b border-border">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">
              Session
            </span>
            <span className="text-[12px] font-medium truncate">
              {activeId
                ? conversationsQuery.data?.find(c => c.id === activeId)?.title
                : "New query"}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <ModeToggle mode={mode} onChange={setMode} />
            <div className="hidden md:flex items-center gap-1 mx-2 text-[10px] font-mono text-muted-foreground">
              <Kbd className="h-4 text-[9px]">⌘</Kbd>
              <Kbd className="h-4 text-[9px]">↵</Kbd>
              <span className="ml-1">send</span>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={fullscreen ? "Exit full screen" : "Full screen"}
              onClick={() => setFullscreen(v => !v)}
            >
              {fullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </Button>
            {fullscreen && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label="Close"
                onClick={() => setFullscreen(false)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        <div
          ref={centerScrollRef}
          className="flex-1 min-h-0 overflow-y-auto"
        >
          <div className="max-w-3xl mx-auto w-full px-4 py-6 md:px-6 md:py-8">
            {!activeId && !isStreaming && (
              mode === "voice" ? (
                <VoiceHero
                  voice={voice}
                  onPickPrompt={prompt => {
                    // Prompt cards flip to text mode and prefill the question
                    // — faster than dictating it verbatim.
                    setMode("text");
                    setQuestion(prompt);
                    requestAnimationFrame(() => textareaRef.current?.focus());
                  }}
                />
              ) : (
                <EmptyState
                  onPick={prompt => {
                    setQuestion(prompt);
                    requestAnimationFrame(() => textareaRef.current?.focus());
                  }}
                />
              )
            )}
            {activeId && messagesQuery.isLoading && (
              <div className="space-y-3">
                {[0, 1].map(i => (
                  <Skeleton key={i} className="h-16 w-full" />
                ))}
              </div>
            )}
            <div className="space-y-5">
              <AnimatePresence initial={false}>
                {messages.map((m, idx) => (
                  <MessageRow
                    isStreaming={
                      stream.kind === "active" &&
                      m.id === stream.assistantMessageId
                    }
                    onJumpToPrompt={
                      m.role === "user"
                        ? () => {
                            // Scroll the matching Q/A pair to the top of the
                            // center pane so the reader can re-read it.
                            const root = centerScrollRef.current;
                            const target = root?.querySelector<HTMLElement>(
                              `[data-msg-id="${m.id}"]`,
                            );
                            if (target && root) {
                              const top =
                                target.getBoundingClientRect().top -
                                root.getBoundingClientRect().top +
                                root.scrollTop -
                                12;
                              root.scrollTo({ top, behavior: "smooth" });
                            }
                          }
                        : undefined
                    }
                    onFollowUpPick={prompt => {
                      // Clicked follow-up questions inside a refusal
                      // handoff get treated the same way as the empty-
                      // state prompt cards: flip to text mode, prefill
                      // the textarea, focus it. User confirms by hitting
                      // send — never auto-submits silently.
                      setMode("text");
                      setQuestion(prompt);
                      requestAnimationFrame(() =>
                        textareaRef.current?.focus(),
                      );
                    }}
                    index={idx}
                    key={m.id}
                    message={m}
                    citationCtx={citationCtx}
                  />
                ))}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* ask box — voice bar or text input depending on mode.
            In voice mode the hero orb IS the control on the empty
            screen, so the bottom bar only shows once a conversation
            has started (otherwise you get two orbs stacked). */}
        {mode === "voice" ? (
          (activeId || isStreaming) ? <VoiceBar voice={voice} /> : null
        ) : (
          <form
            className="border-t border-border bg-background"
            onSubmit={e => {
              e.preventDefault();
              submit();
            }}
          >
            <div className="max-w-3xl mx-auto px-4 py-3 md:px-6 md:py-4">
              <div className="relative flex items-center gap-2 rounded-lg border border-border bg-muted/20 focus-within:border-primary/50 focus-within:bg-background transition-colors pr-2">
                <Textarea
                  ref={textareaRef}
                  value={question}
                  onChange={e => setQuestion(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault();
                      submit();
                    }
                  }}
                  placeholder="Ask about a policy, company, or recent change…"
                  className="min-h-[40px] max-h-[180px] resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 text-[13.5px] py-2.5"
                  rows={1}
                />
                <div className="flex items-center gap-1 self-center">
                  {isStreaming ? (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      aria-label="Stop"
                      className="inline-flex items-center justify-center h-8 w-8 rounded-md bg-muted text-foreground hover:bg-muted/80 transition-colors"
                    >
                      <Square className="h-3 w-3 fill-current" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!question.trim()}
                      aria-label="Send"
                      className={cn(
                        "inline-flex items-center justify-center h-8 w-8 rounded-md transition-colors",
                        "bg-primary text-primary-foreground hover:bg-primary/90",
                        "disabled:opacity-40 disabled:pointer-events-none",
                      )}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </form>
        )}
      </section>

      {/* ──── right rail: sources cockpit ──── */}
      <SourcesRail
        sources={focusedAnswer.sources}
        isStreaming={isStreaming}
        hoveredCitation={hoveredCitation}
        highlightedCitation={highlightedCitation}
        lastCited={lastCited}
        registerRef={(idx, el) => {
          if (el) sourceRefs.current.set(idx, el);
          else sourceRefs.current.delete(idx);
        }}
        onCompanyClick={company => {
          // Scroll center to the first mention of the company.
          const root = centerScrollRef.current;
          if (!root) return;
          const target = root.querySelector(
            `[data-company="${cssEscape(company)}"]`,
          ) as HTMLElement | null;
          if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
      />
    </div>
  );

  return workspace;
}

function cssEscape(value: string): string {
  // Best-effort escape for use inside attribute selectors.
  if (typeof window !== "undefined" && (window as { CSS?: { escape?: (s: string) => string } }).CSS?.escape) {
    return (window as unknown as { CSS: { escape: (s: string) => string } }).CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}
