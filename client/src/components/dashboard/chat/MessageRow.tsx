import { motion } from "framer-motion";
import { Loader2 } from "lucide-react";
import { AnswerCard } from "../AnswerCard";
import { formatRelativeTime } from "../diff-helpers";
import type { Message } from "./types";

/** A question, or the answer to it. */
export function MessageRow({
  message,
  citationCtx,
  isStreaming,
  onJumpToPrompt,
  onFollowUpPick,
  index,
}: {
  message: Message;
  citationCtx: {
    onCitationClick: (n: number) => void;
    onCitationHover: (n: number | null) => void;
  };
  isStreaming: boolean;
  onJumpToPrompt?: () => void;
  onFollowUpPick?: (prompt: string) => void;
  index: number;
}) {
  const isUser = message.role === "user";

  if (isUser) {
    // Prompt header — clickable to scroll this Q/A pair to the top of
    // the pane, so the reader can jump back to a specific question.
    return (
      <motion.div
        initial={{ opacity: 0, y: 2 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.12 }}
        className="relative pl-4 pt-2"
        data-msg-id={message.id}
        data-msg-index={index}
      >
        <span
          aria-hidden
          className="absolute left-0 top-2 bottom-1 w-[2px] bg-primary/60 rounded-full"
        />
        <button
          type="button"
          onClick={onJumpToPrompt}
          className="w-full text-left group/prompt rounded -ml-1 pl-1 pr-2 py-0.5 hover:bg-primary/[0.04] transition-colors"
          title="Jump to this question"
        >
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[9.5px] font-mono uppercase tracking-[0.14em] text-muted-foreground">
              Prompt
            </span>
            <span className="text-[9.5px] font-mono text-muted-foreground/60">
              {formatRelativeTime(message.created_at)}
            </span>
            <span className="text-[9.5px] font-mono text-muted-foreground/0 group-hover/prompt:text-muted-foreground/70 transition-colors ml-auto">
              ↑ jump
            </span>
          </div>
          <div className="text-[15px] font-medium leading-[1.4] text-foreground">
            {message.content}
          </div>
        </button>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 3 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.14 }}
      className="pl-4 relative"
      data-company-anchors
      data-msg-id={message.id}
      data-msg-index={index}
    >
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[9.5px] font-mono uppercase tracking-[0.14em] text-primary/70">
          Answer
        </span>
        {isStreaming && (
          <span className="inline-flex items-center gap-1 text-[9.5px] font-mono uppercase tracking-[0.08em] text-primary">
            <span className="h-1 w-1 rounded-full bg-primary animate-pulse" />
            live
          </span>
        )}
      </div>
      {message.content ? (
        <AnswerCard
          text={message.content}
          sources={message.sources ?? []}
          isStreaming={isStreaming}
          citationCtx={citationCtx}
          onFollowUpPick={onFollowUpPick}
        />
      ) : isStreaming ? (
        <div className="inline-flex items-center gap-2 text-[12px] font-mono text-muted-foreground uppercase tracking-[0.08em]">
          <Loader2 className="h-3 w-3 animate-spin" /> Thinking
        </div>
      ) : (
        // Interrupted, or still being written in another window.
        <p className="text-[12px] text-muted-foreground">
          There is no answer here yet. If it was interrupted, ask the question
          again.
        </p>
      )}
    </motion.div>
  );
}
