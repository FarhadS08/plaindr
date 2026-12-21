import type { RefObject } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/** The text field for a question, with a button to send or to stop. */
export function QuestionForm({
  value,
  onChange,
  onSubmit,
  isWriting,
  onStop,
  textareaRef,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  /** An answer is being written, so the button stops it. */
  isWriting: boolean;
  onStop: () => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  return (
    <form
      className="border-t border-border bg-background"
      onSubmit={e => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="max-w-3xl mx-auto px-4 py-3 md:px-6 md:py-4">
        <div className="relative flex items-center gap-2 rounded-lg border border-border bg-muted/20 focus-within:border-primary/50 focus-within:bg-background transition-colors pr-2">
          <Textarea
            ref={textareaRef}
            value={value}
            onChange={e => onChange(e.target.value)}
            onKeyDown={e => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.metaKey &&
                !e.ctrlKey
              ) {
                e.preventDefault();
                onSubmit();
              }
            }}
            placeholder="Ask about a policy, company, or recent change…"
            className="min-h-[40px] max-h-[180px] resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 text-[13.5px] py-2.5"
            rows={1}
          />
          <div className="flex items-center gap-1 self-center">
            {isWriting ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Stop"
                className="inline-flex items-center justify-center h-8 w-8 rounded-md bg-muted text-foreground hover:bg-muted/80 transition-colors"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!value.trim()}
                aria-label="Send"
                className={cn(
                  "inline-flex items-center justify-center h-8 w-8 rounded-md transition-colors",
                  "bg-primary text-primary-foreground hover:bg-primary/90",
                  "disabled:opacity-40 disabled:pointer-events-none"
                )}
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
