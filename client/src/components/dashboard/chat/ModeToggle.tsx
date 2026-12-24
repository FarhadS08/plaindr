import type { ComponentType } from "react";
import { Keyboard, Mic } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AskMode } from "./types";

export function ModeToggle({
  mode,
  onChange,
}: {
  mode: AskMode;
  onChange: (mode: AskMode) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Ask mode"
      className="inline-flex items-center rounded-full border border-border bg-muted/30 p-0.5"
    >
      <ModeTab
        active={mode === "voice"}
        onClick={() => onChange("voice")}
        icon={Mic}
        label="Voice"
      />
      <ModeTab
        active={mode === "text"}
        onClick={() => onChange("text")}
        icon={Keyboard}
        label="Text"
      />
    </div>
  );
}

function ModeTab({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: ComponentType<{ className?: string }>;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11px] font-medium transition-colors",
        active
          ? "bg-background text-foreground shadow-sm"
          : "text-muted-foreground hover:text-foreground"
      )}
    >
      <Icon className="h-3 w-3" />
      {label}
    </button>
  );
}
