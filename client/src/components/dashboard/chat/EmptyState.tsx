import { Sparkles } from "lucide-react";
import { EmptyPromptsArea } from "../EmptyPromptsArea";

export function EmptyState({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <div className="flex flex-col items-center text-center py-14">
      <div className="relative mb-6">
        <div className="absolute inset-0 rounded-full bg-primary/20 blur-2xl" />
        <div className="relative h-14 w-14 rounded-full bg-gradient-to-br from-primary/30 via-primary/10 to-transparent border border-primary/25 grid place-items-center">
          <Sparkles className="h-6 w-6 text-primary" />
        </div>
      </div>
      <h2 className="text-[22px] font-semibold tracking-tight">
        What would you like to know?
      </h2>
      <p className="text-[13px] text-muted-foreground mt-1.5 max-w-md leading-relaxed mb-8">
        Cited answers from real policy documents. Each
        <span className="mx-1 inline-block h-4 px-1 rounded border border-border bg-muted font-mono text-[10px] align-middle">
          [N]
        </span>
        in the answer maps to a source on the right rail.
      </p>
      <EmptyPromptsArea onPick={onPick} />
    </div>
  );
}
