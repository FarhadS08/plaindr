/** Where a question is saved. The id is null until a new chat is created. */
export interface Chat {
  id: string | null;
}

/**
 * Answers questions one at a time, in the order they were asked. Talking is
 * faster than writing answers, so spoken questions have to wait their turn.
 * Each one stays with the chat it was asked in, whatever is open by then.
 */
export class QuestionQueue<Answer> {
  private last: Promise<unknown> = Promise.resolve();
  private generation = 0;
  // Shared by all questions asked in a new chat. The first one that is saved
  // sets the id.
  private newChat: Chat = { id: null };
  private readonly dropped = new Set<string>();

  constructor(
    private readonly answer: (question: string, chat: Chat) => Promise<Answer>
  ) {}

  /** Resolves with the answer, or null if the question was dropped before. */
  add(
    question: string,
    conversationId: string | null = null
  ): Promise<Answer | null> {
    const generation = this.generation;
    const chat = conversationId ? { id: conversationId } : this.newChat;
    const turn = this.last.then(() => {
      const isDropped =
        generation !== this.generation ||
        (chat.id !== null && this.dropped.has(chat.id));
      return isDropped ? null : this.answer(question, chat);
    });
    // A question that failed must not hold up the ones behind it.
    this.last = turn.catch(() => {});
    return turn;
  }

  /** Forget the questions waiting for a conversation that was deleted. */
  drop(conversationId: string): void {
    this.dropped.add(conversationId);
  }

  /** Forget all waiting questions and the new chat they belong to. */
  clear(): void {
    this.generation += 1;
    this.newChat = { id: null };
  }
}
