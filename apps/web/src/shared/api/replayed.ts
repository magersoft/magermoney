/**
 * The answers that are not news. The server answers a repeated create with what it
 * answered the first time (ADR 0007), and the record may have been changed since: that
 * it is saved is true, and what it holds has to be read. `parse` marks them.
 */
const replayed = new WeakSet<object>();

/** Each record of an answer that is a list, too: they are put into their list one by one. */
export function markReplayed(answer: unknown): void {
  for (const one of Array.isArray(answer) ? [answer, ...answer] : [answer])
    if (typeof one === 'object' && one !== null) replayed.add(one);
}

export const isReplayed = (answer: unknown): boolean =>
  typeof answer === 'object' && answer !== null && replayed.has(answer);
