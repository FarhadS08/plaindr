import type { ComponentProps, MouseEvent, ReactNode } from "react";
import { motion } from "framer-motion";
import {
  CheckSquare,
  Clock,
  Loader2,
  MessageSquare,
  Pencil,
  RefreshCw,
  Square,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { revealOnHover } from "@/lib/revealOnHover";
import { cn } from "@/lib/utils";

/** A saved conversation in the list on the history page. */
export function ConversationRow({
  title,
  date,
  isOpen,
  isChecked,
  onClick,
  titleEditor,
  isRegenerating,
  onEdit,
  onRegenerate,
  onDelete,
}: {
  title: string;
  date: string;
  isOpen: boolean;
  /** Null unless several conversations are being selected. */
  isChecked: boolean | null;
  onClick: () => void;
  /** Takes the place of the title while it is being edited. */
  titleEditor?: ReactNode;
  isRegenerating: boolean;
  onEdit: (e: MouseEvent) => void;
  onRegenerate: (e: MouseEvent) => void;
  onDelete: () => void;
}) {
  const icon =
    isChecked === null ? (
      <MessageSquare
        className={cn(
          "w-4 h-4 flex-shrink-0",
          isOpen ? "text-primary" : "text-muted-foreground"
        )}
      />
    ) : isChecked ? (
      <CheckSquare className="w-4 h-4 flex-shrink-0 text-primary" />
    ) : (
      <Square className="w-4 h-4 flex-shrink-0 text-muted-foreground" />
    );
  const dateLine = (
    <span className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
      <Clock className="w-3 h-3" />
      {date}
    </span>
  );
  const layout = "flex flex-1 min-w-0 items-center gap-2 sm:gap-3 p-3";

  return (
    <motion.div
      initial={{ opacity: 0, x: -10 }}
      animate={{ opacity: 1, x: 0 }}
      className={cn(
        "group relative flex items-center rounded-xl transition-all duration-200",
        isOpen
          ? "bg-primary/10 border border-primary/20"
          : "hover:bg-muted/50",
        isChecked && !isOpen && "bg-primary/5"
      )}
    >
      {titleEditor ? (
        <div className={layout}>
          {icon}
          <div className="flex-1 min-w-0">
            {titleEditor}
            {dateLine}
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={onClick}
            aria-pressed={isChecked ?? undefined}
            className={cn(
              layout,
              "pr-2 sm:pr-3 text-left cursor-pointer rounded-xl",
              "outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            )}
          >
            {icon}
            <span className="block flex-1 min-w-0">
              <span className="block text-sm font-medium truncate">
                {title}
              </span>
              {dateLine}
            </span>
          </button>

          <div
            className={cn("flex items-center gap-0.5 pr-3", revealOnHover)}
          >
            <RowAction label="Edit title" onClick={onEdit}>
              <Pencil className="w-3 h-3 text-muted-foreground" />
            </RowAction>
            <RowAction
              label="Regenerate AI title"
              onClick={onRegenerate}
              disabled={isRegenerating}
            >
              {isRegenerating ? (
                <Loader2 className="w-3 h-3 animate-spin text-primary" />
              ) : (
                <RefreshCw className="w-3 h-3 text-muted-foreground" />
              )}
            </RowAction>
            <RowAction label="Delete conversation" onClick={onDelete}>
              <Trash2 className="w-3 h-3 text-destructive" />
            </RowAction>
          </div>
        </>
      )}
    </motion.div>
  );
}

function RowAction({
  label,
  ...props
}: { label: string } & ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 rounded-full flex-shrink-0"
          aria-label={label}
          {...props}
        />
      </TooltipTrigger>
      <TooltipContent side="top">
        <p>{label}</p>
      </TooltipContent>
    </Tooltip>
  );
}
