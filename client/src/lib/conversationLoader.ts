export type LoadedMessages<Message> = {
  messages: Message[];
  status: "loading" | "ready" | "failed";
};

/**
 * Loads the messages of the conversation the user selects. An answer that
 * arrives after the user has selected something else is dropped, so messages
 * never appear under another conversation's title.
 */
export class ConversationLoader<Message> {
  private selection = 0;

  constructor(
    /** Resolves with null when the messages couldn't be loaded. */
    private readonly load: (id: string) => Promise<Message[] | null>,
    private readonly show: (state: LoadedMessages<Message>) => void
  ) {}

  async select(id: string): Promise<void> {
    const selection = ++this.selection;
    this.show({ messages: [], status: "loading" });
    const messages = await this.load(id).catch(error => {
      console.error("Failed to fetch messages:", error);
      return null;
    });
    if (selection !== this.selection) return;
    this.show(
      messages
        ? { messages, status: "ready" }
        : { messages: [], status: "failed" }
    );
  }
}
