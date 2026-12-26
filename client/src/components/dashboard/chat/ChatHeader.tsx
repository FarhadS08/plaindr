import type { ComponentType } from "react";
import {
  FileText,
  History,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { ModeToggle } from "./ModeToggle";
import type { AskMode } from "./types";

/** The buttons take over from the side columns while those are hidden. */
export function ChatHeader({
  title,
  mode,
  onModeChange,
  fullscreen,
  onFullscreenChange,
  onOpenHistory,
  onNew,
  onOpenSources,
}: {
  title: string | undefined;
  mode: AskMode;
  onModeChange: (mode: AskMode) => void;
  fullscreen: boolean;
  onFullscreenChange: (fullscreen: boolean) => void;
  onOpenHistory: () => void;
  onNew: () => void;
  onOpenSources: () => void;
}) {
  return (
    <div className="@container h-11 px-2 sm:px-4 flex items-center justify-between gap-2 border-b border-border">
      <div className="flex items-center gap-1 sm:gap-2 min-w-0">
        <IconButton
          icon={History}
          label="History"
          onClick={onOpenHistory}
          className="lg:hidden"
        />
        <IconButton
          icon={MessageSquarePlus}
          label="New chat"
          onClick={onNew}
          className="lg:hidden"
        />
        <span className="hidden sm:inline text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">
          Session
        </span>
        <span className="text-[12px] font-medium truncate">{title}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <ModeToggle mode={mode} onChange={onModeChange} />
        {/* Only where the column is wide enough to leave room for the title. */}
        <div className="hidden @lg:flex items-center gap-1 mx-2 text-[10px] font-mono text-muted-foreground">
          <Kbd className="h-4 text-[9px]">⌘</Kbd>
          <Kbd className="h-4 text-[9px]">↵</Kbd>
          <span className="ml-1">send</span>
        </div>
        <IconButton
          icon={FileText}
          label="Sources"
          onClick={onOpenSources}
          className="xl:hidden"
        />
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          aria-label={fullscreen ? "Exit full screen" : "Full screen"}
          onClick={() => onFullscreenChange(!fullscreen)}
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
            onClick={() => onFullscreenChange(false)}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}

function IconButton({
  icon: Icon,
  label,
  onClick,
  className,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
  className: string;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn("h-7 w-7", className)}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon className="h-3.5 w-3.5" />
    </Button>
  );
}
