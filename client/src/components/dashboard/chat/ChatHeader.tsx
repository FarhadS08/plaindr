import { Maximize2, Minimize2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ModeToggle } from "./ModeToggle";
import type { AskMode } from "./types";

export function ChatHeader({
  title,
  mode,
  onModeChange,
  fullscreen,
  onFullscreenChange,
}: {
  title: string | undefined;
  mode: AskMode;
  onModeChange: (mode: AskMode) => void;
  fullscreen: boolean;
  onFullscreenChange: (fullscreen: boolean) => void;
}) {
  return (
    <div className="h-11 px-4 flex items-center justify-between border-b border-border">
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">
          Session
        </span>
        <span className="text-[12px] font-medium truncate">{title}</span>
      </div>
      <div className="flex items-center gap-1">
        <ModeToggle mode={mode} onChange={onModeChange} />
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
