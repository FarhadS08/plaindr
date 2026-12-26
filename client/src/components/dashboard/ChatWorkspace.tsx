import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { useActiveOrgId } from "@/_core/hooks/useActiveOrg";
import { Skeleton } from "@/components/ui/skeleton";
import { useAnswers } from "@/hooks/useAnswers";
import { useVoiceAgent } from "@/hooks/useVoiceAgent";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { lastCitationIndex } from "./AnswerCard";
import { ChatHeader } from "./chat/ChatHeader";
import { ConversationRail } from "./chat/ConversationRail";
import { EmptyState } from "./chat/EmptyState";
import { MessageRow } from "./chat/MessageRow";
import { latestExchange, latestSources, withDraft } from "./chat/messages";
import { QuestionForm } from "./chat/QuestionForm";
import { SidePanel } from "./chat/SidePanel";
import { SourcesRail } from "./chat/SourcesRail";
import type { AskMode, Message } from "./chat/types";
import { useCitations } from "./chat/useCitations";
import { VoiceBar, VoiceHero } from "./chat/VoicePanel";

// Closer to the end than this, the pane follows the answer. Further up, the
// reader is somewhere else and shouldn't be pulled away.
const FOLLOW_ANSWER_PX = 120;

// From this width on (Tailwind's xl), the sources have a column of their own.
const SOURCES_FIT = "(min-width: 80rem)";

/**
 * The chat: earlier conversations, the open one, and the sources behind its
 * latest answer.
 *
 *   ┌──────────┬────────────────────────────┬─────────────────────┐
 *   │ History  │ Conversation               │ Sources             │
 *   └──────────┴────────────────────────────┴─────────────────────┘
 *
 * Sources need an xl screen and History an lg one. Below that, buttons in the
 * header open them as panels.
 *
 * Questions are typed or spoken. Both go through `useAnswers`, so a spoken
 * one is saved and answered in writing just like a typed one, while the
 * voice agent gives a short answer aloud.
 */
export function ChatWorkspace() {
  const utils = trpc.useUtils();
  const organizationId = useActiveOrgId();
  const { data: conversations, isLoading: isLoadingConversations } =
    trpc.conversations.list.useQuery({ organization_id: organizationId });
  const deleteConversation = trpc.conversations.delete.useMutation();

  const [activeId, setActiveId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [mode, setMode] = useState<AskMode>("voice");
  const [fullscreen, setFullscreen] = useState(false);
  const [panel, setPanel] = useState<"history" | "sources" | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);

  const conversation = trpc.conversations.get.useQuery(
    { id: activeId ?? "" },
    { enabled: !!activeId }
  );
  const citations = useCitations();
  const answers = useAnswers({
    conversationId: activeId,
    organizationId,
    onConversationStarted: setActiveId,
  });

  // An answer may still be written in a conversation the user has left.
  const draft =
    answers.draft?.conversationId === activeId ? answers.draft : null;
  const isWritingHere = draft?.status === "writing";
  const messages = useMemo(
    () => withDraft((conversation.data?.messages ?? []) as Message[], draft),
    [conversation.data, draft]
  );

  const voice = useVoiceAgent({
    organizationId,
    screen: useMemo(
      () => (isWritingHere ? null : latestExchange(messages)),
      [isWritingHere, messages]
    ),
    onLookup: answers.ask,
  });

  /* ───── choosing a conversation ───── */

  const openConversation = useCallback(
    (id: string | null) => {
      setActiveId(id);
      setPanel(null);
      citations.clear();
    },
    [citations.clear]
  );

  const newChat = useCallback(() => {
    answers.reset();
    openConversation(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [answers.reset, openConversation]);

  // Nothing may land in a conversation of the organization the user left.
  const scopeRef = useRef(organizationId);
  useEffect(() => {
    if (scopeRef.current === organizationId) return;
    scopeRef.current = organizationId;
    answers.reset();
    openConversation(null);
  }, [organizationId, answers.reset, openConversation]);

  // Start with the newest conversation, once per organization. After that,
  // the user's choice counts, including the empty one from "New chat".
  const openedForRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!conversations || openedForRef.current === organizationId) return;
    openedForRef.current = organizationId;
    setActiveId(current => current ?? conversations[0]?.id ?? null);
  }, [conversations, organizationId]);

  async function removeConversation({
    id,
    title,
  }: {
    id: string;
    title: string;
  }) {
    if (!window.confirm(`Delete "${title}"? This cannot be undone.`)) return;
    try {
      if (id === activeId) answers.reset();
      await deleteConversation.mutateAsync({ id });
      if (id === activeId) openConversation(null);
      await utils.conversations.list.invalidate();
    } catch (error) {
      console.error("[chat] couldn't delete the conversation:", error);
      toast.error("The conversation couldn't be deleted. Please try again.");
    }
  }

  /* ───── asking ───── */

  async function submit() {
    if (!question.trim()) return;
    setQuestion("");
    const accepted = await answers.ask(question);
    if (!accepted) setQuestion(current => current || question);
  }

  /** Put a suggested question into the text field. The user sends it. */
  const suggest = useCallback((prompt: string) => {
    setMode("text");
    setQuestion(prompt);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, []);

  // The command palette hands a question over in the address (?q=). Take it
  // once and remove it, so that a refresh doesn't bring it back.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const handedOver = params.get("q");
    if (!handedOver) return;
    params.delete("q");
    const rest = params.toString();
    window.history.replaceState(
      {},
      "",
      window.location.pathname + (rest ? `?${rest}` : "")
    );
    suggest(handedOver);
  }, [suggest]);

  // ⌘K belongs to the command palette.
  const onShortcut = useEffectEvent((e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      if (!answers.isWriting) void submit();
    } else if (e.key === "Escape" && fullscreen && !e.defaultPrevented) {
      e.preventDefault();
      setFullscreen(false);
    }
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onShortcut(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  /* ───── scrolling ───── */

  useEffect(() => {
    const pane = paneRef.current;
    if (!pane || !isWritingHere) return;
    const toBottom = pane.scrollHeight - (pane.scrollTop + pane.clientHeight);
    if (toBottom < FOLLOW_ANSWER_PX) pane.scrollTop = pane.scrollHeight;
  }, [draft, isWritingHere]);

  function jumpToMessage(id: string) {
    const pane = paneRef.current;
    const target = pane?.querySelector(`[data-msg-id="${CSS.escape(id)}"]`);
    if (!pane || !target) return;
    const top =
      target.getBoundingClientRect().top -
      pane.getBoundingClientRect().top +
      pane.scrollTop -
      12;
    pane.scrollTo({ top, behavior: "smooth" });
  }

  function jumpToCompany(company: string) {
    setPanel(null);
    paneRef.current
      ?.querySelector(`[data-company="${CSS.escape(company)}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const citationHandlers = useMemo(
    () => ({
      ...citations.handlers,
      onCitationClick: (index: number) => {
        citations.handlers.onCitationClick(index);
        if (!window.matchMedia(SOURCES_FIT).matches) setPanel("sources");
      },
    }),
    [citations.handlers]
  );

  // The panel's tiles appear only after the click on a citation.
  function showHighlighted(index: number, tile: HTMLElement | null) {
    if (index === citations.highlighted) {
      tile?.scrollIntoView({ block: "center" });
    }
  }

  const historyProps = {
    conversations,
    isLoading: isLoadingConversations,
    activeId,
    onNew: newChat,
    onSelect: openConversation,
    onDelete: removeConversation,
  };
  const sourcesProps = {
    sources: isWritingHere ? draft.sources : latestSources(messages),
    isStreaming: isWritingHere,
    hoveredCitation: citations.hovered,
    highlightedCitation: citations.highlighted,
    lastCited: isWritingHere ? lastCitationIndex(draft.text) : null,
    onCompanyClick: jumpToCompany,
  };

  return (
    <div
      className={cn(
        "grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_400px] 2xl:grid-cols-[260px_minmax(0,1fr)_440px] h-full w-full bg-background overflow-hidden",
        fullscreen && "fixed inset-0 z-50"
      )}
    >
      <ConversationRail {...historyProps} className="hidden lg:flex" />

      <section className="flex flex-col min-h-0 xl:border-r border-border">
        <ChatHeader
          title={
            activeId
              ? conversations?.find(c => c.id === activeId)?.title
              : "New query"
          }
          mode={mode}
          onModeChange={setMode}
          fullscreen={fullscreen}
          onFullscreenChange={setFullscreen}
          onOpenHistory={() => setPanel("history")}
          onNew={newChat}
          onOpenSources={() => setPanel("sources")}
        />

        <div ref={paneRef} className="flex-1 min-h-0 overflow-y-auto">
          <div className="max-w-3xl mx-auto w-full px-4 py-6 md:px-6 md:py-8">
            {!activeId &&
              (mode === "voice" ? (
                <VoiceHero voice={voice} onPickPrompt={suggest} />
              ) : (
                <EmptyState onPick={suggest} />
              ))}
            {activeId && conversation.isLoading && (
              <div className="space-y-3">
                {[0, 1].map(i => (
                  <Skeleton key={i} className="h-16 w-full" />
                ))}
              </div>
            )}
            <div className="space-y-5">
              <AnimatePresence initial={false}>
                {messages.map((message, index) => (
                  <MessageRow
                    key={message.id}
                    index={index}
                    message={message}
                    isStreaming={
                      isWritingHere && message.id === draft?.messageId
                    }
                    citationCtx={citationHandlers}
                    onJumpToPrompt={() => jumpToMessage(message.id)}
                    onFollowUpPick={suggest}
                  />
                ))}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* On the empty screen, the large orb is the voice control. */}
        {mode === "text" ? (
          <QuestionForm
            value={question}
            onChange={setQuestion}
            onSubmit={submit}
            isWriting={answers.isWriting}
            onStop={answers.stop}
            textareaRef={textareaRef}
          />
        ) : (
          activeId && <VoiceBar voice={voice} />
        )}
      </section>

      <SourcesRail
        {...sourcesProps}
        registerRef={citations.registerTile}
        className="hidden xl:flex"
      />

      <SidePanel
        title="History"
        side="left"
        open={panel === "history"}
        onClose={() => setPanel(null)}
      >
        {/* The padding keeps the count clear of the close button. */}
        <ConversationRail
          {...historyProps}
          className="flex-1 border-r-0 [&>div:first-child]:pr-10"
        />
      </SidePanel>
      <SidePanel
        title="Sources"
        side="right"
        open={panel === "sources"}
        onClose={() => setPanel(null)}
      >
        <SourcesRail
          {...sourcesProps}
          registerRef={showHighlighted}
          className="flex-1"
        />
      </SidePanel>
    </div>
  );
}
