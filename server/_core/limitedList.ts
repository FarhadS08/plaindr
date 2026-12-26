import { z } from "zod";

/**
 * A list with a maximum length. A plain `z.array(item).max(n)` checks every
 * item before it looks at the length; this one looks at the length first.
 */
export function limitedList<T extends z.ZodType>(item: T, max: number) {
  return z.array(z.unknown()).max(max).pipe(z.array(item)) as unknown as z.ZodType<
    z.output<T>[],
    z.input<T>[]
  >;
}
