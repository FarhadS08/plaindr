import { MessageSquarePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ConversationItem } from "./ConversationItem";

type Conversation = {
  id: string;
  user_id: string;
  title: string;
  updated_at: string;
};

/** Earlier conversations, and the button for a new one. */
export function ConversationRail({
  conversations,
  userId,
  isLoading,
  activeId,
  onNew,
  onSelect,
  onDelete,
  className,
}: {
  conversations: Conversation[] | undefined;
  /** Who is signed in: only their own conversations can be deleted. */
  userId: string | undefined;
  isLoading: boolean;
  activeId: string | null;
  onNew: () => void;
  onSelect: (id: string) => void;
  onDelete: (conversation: Conversation) => void;
  className?: string;
}) {
  return (
    <aside
      className={cn(
        "flex flex-col min-h-0 border-r border-border bg-muted/20",
        className
      )}
    >
      <div className="h-11 px-3 flex items-center justify-between border-b border-border">
        <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">
          History
        </span>
        <span className="text-[10px] font-mono text-muted-foreground">
          {conversations?.length ?? 0}
        </span>
      </div>
      <div className="p-2 border-b border-border">
        <Button
          variant="outline"
          size="sm"
          onClick={onNew}
          className="w-full gap-2 h-8 justify-start text-[12px] font-medium"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
          New chat
        </Button>
      </div>
      <ScrollArea className="flex-1 min-h-0">
        {isLoading && (
          <div className="p-2 space-y-1.5">
            {[0, 1, 2].map(i => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        )}
        {conversations?.length === 0 && (
          <p className="px-3 py-4 text-[11px] text-muted-foreground">
            No chats yet. Ask below to start.
          </p>
        )}
        <div className="py-1">
          {conversations?.map(conversation => (
            <ConversationItem
              key={conversation.id}
              title={conversation.title}
              updatedAt={conversation.updated_at}
              active={conversation.id === activeId}
              onClick={() => onSelect(conversation.id)}
              onDelete={
                conversation.user_id === userId
                  ? () => onDelete(conversation)
                  : undefined
              }
            />
          ))}
        </div>
      </ScrollArea>
    </aside>
  );
}
