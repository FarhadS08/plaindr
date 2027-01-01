import { Trash2 } from "lucide-react";
import { revealOnHover } from "@/lib/revealOnHover";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "../diff-helpers";

export function ConversationItem({
  title,
  updatedAt,
  active,
  onClick,
  onDelete,
}: {
  title: string;
  updatedAt: string;
  active: boolean;
  onClick: () => void;
  /** Missing for a conversation that the user may only read. */
  onDelete?: () => void;
}) {
  return (
    <div
      className={cn(
        "relative w-full border-l-2 transition-colors group",
        active
          ? "bg-background border-primary"
          : "border-transparent hover:bg-background/60"
      )}
    >
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left px-3 py-2 pr-8"
      >
        <div
          className={cn(
            "text-[12.5px] leading-tight break-words line-clamp-2",
            active
              ? "font-semibold text-foreground"
              : "font-medium text-foreground/90"
          )}
        >
          {title}
        </div>
        <div className="flex items-center gap-1.5 mt-1">
          <span
            className={cn(
              "h-1 w-1 rounded-full",
              active ? "bg-primary" : "bg-muted-foreground/40"
            )}
          />
          <span className="text-[10px] text-muted-foreground font-mono uppercase tracking-wide">
            {formatRelativeTime(updatedAt, { short: true })}
          </span>
        </div>
      </button>
      {onDelete && (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            onDelete();
          }}
          aria-label="Delete conversation"
          title="Delete conversation"
          className={cn(
            "absolute top-1.5 right-1.5 h-6 w-6 grid place-items-center rounded",
            "text-muted-foreground/60 hover:text-destructive hover:bg-destructive/10",
            revealOnHover,
            "max-lg:opacity-100 max-lg:pointer-events-auto"
          )}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
