import { MessageSquarePlus } from "lucide-react";
import { Button } from "@/components/ui/button";

/** In place of the text field in a conversation that isn't the user's. */
export function ReadOnlyNote({ onNew }: { onNew: () => void }) {
  return (
    <div className="border-t border-border bg-background">
      <div className="max-w-3xl mx-auto px-4 py-3 md:px-6 md:py-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12px] text-muted-foreground">
          A colleague started this conversation, so you can only read it.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={onNew}
          className="gap-2 h-8 text-[12px] font-medium"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
          New chat
        </Button>
      </div>
    </div>
  );
}
