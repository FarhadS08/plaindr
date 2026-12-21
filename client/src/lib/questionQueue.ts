/**
 * Answers questions one at a time, in the order they were asked. Talking is
 * faster than writing answers, so spoken questions have to wait their turn.
 */
export class QuestionQueue<Answer> {
  private last: Promise<unknown> = Promise.resolve();
  private generation = 0;

  constructor(private readonly answer: (question: string) => Promise<Answer>) {}

  /** Resolves with the answer, or null if the queue was cleared before. */
  add(question: string): Promise<Answer | null> {
    const generation = this.generation;
    const turn = this.last.then(() =>
      generation === this.generation ? this.answer(question) : null
    );
    // A question that failed must not hold up the ones behind it.
    this.last = turn.catch(() => {});
    return turn;
  }

  /** Forget the questions that are still waiting. */
  clear(): void {
    this.generation += 1;
  }
}
