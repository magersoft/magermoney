/**
 * When the writes of this tab were made, for their order alone. The clock of a device
 * can be put back, and then a write made now would go before one that has been waiting
 * since before that, or lose to it (ADR 0031). So the time here never goes back.
 */
let last = 0;

/** The time of something made now: later than anything before it. */
export const madeNow = (): number => (last = Math.max(Date.now(), last + 1));

/** A write that was waiting on the device: what is made from now on is made after it. */
export function madeBefore(at: number): void {
  last = Math.max(last, at);
}

/** The time TanStack has given a write, or the next one here if the clock has gone back since. */
export function inOrder(at: number): number {
  if (at < last) return ++last;
  return (last = at);
}
