/**
 * How long a person waits for a write. A write is never cut off: what became of
 * it nobody would know. But neither may it hold its form for ever.
 */

/**
 * This long without an answer and nobody waits for the request any more, though
 * it goes on. Safari on a phone is reported to drop a silent request after 60
 * seconds, as if the connection were gone: ours has to come first, or the write
 * would be sent again and waited for anew.
 */
export const LET_GO_AFTER = 45_000;
/**
 * The wait is longer than usual by now, and nothing is wrong yet: the person is told
 * that much and no more. That there is no answer is said at `TELL_AFTER`.
 */
export const SLOW_AFTER = 5_000;
const TICK = 500;

/**
 * The server took a write and stayed silent. What is known of it is what is known
 * of a lost answer: it may be saved, and may be sent again (`isUnanswered`).
 */
export class SilentWriteError extends TypeError {
  constructor(
    /** What it says after all. Never settles if it says nothing. */
    readonly answer: Promise<Response> = new Promise(() => undefined),
  ) {
    super('The server did not answer a write in time');
    this.name = 'SilentWriteError';
  }
}

/** Itself, or what a delete made of it. */
export const isSilentWrite = (error: unknown): boolean =>
  error instanceof SilentWriteError ||
  (error instanceof Error && error.cause instanceof SilentWriteError);

/**
 * Calls once the person has looked at the wait for this long. A page out of
 * sight and a device asleep are not a person waiting. Returns what calls it off.
 */
export function afterWaiting(ms: number, call: () => void): () => void {
  let spent = 0;
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    /* One look counts for two at most, and a clock put back for none. */
    if (!document.hidden) spent += Math.min(Math.max(now - last, 0), 2 * TICK);
    last = now;
    if (spent < ms) return;
    clearInterval(timer);
    call();
  }, TICK);
  return () => clearInterval(timer);
}

/**
 * The answer to a write, or `SilentWriteError` once it has been waited for too
 * long. `late` gets an answer that comes after that.
 */
export function answerInTime(
  request: Promise<Response>,
  late: (answer: Response) => void,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    let waiting = true;
    let heard!: (answer: Response) => void;
    const after = new Promise<Response>((resolve) => (heard = resolve));
    const stop = afterWaiting(LET_GO_AFTER, () => {
      waiting = false;
      reject(new SilentWriteError(after));
    });
    request.then(
      async (answer) => {
        /* It is there once all of it is: a body can stop half way. One that broke off is `parse`'s to tell. */
        await answer
          .clone()
          .arrayBuffer()
          .catch(() => undefined);
        stop();
        if (waiting) resolve(answer);
        else {
          late(answer);
          heard(answer);
        }
      },
      (error: unknown) => {
        stop();
        reject(error as Error);
      },
    );
  });
}
