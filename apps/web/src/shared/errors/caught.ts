/**
 * The errors nobody expected, from the first line of the app until what reports
 * them has loaded (`app/after-start.ts`, ADR 0032). This part is in the entry, so it
 * only remembers, in memory and a few. Built without `VITE_SENTRY_DSN` it is empty.
 *
 * Imported first in `main.ts`: a module that fails while the app is put together
 * is heard too.
 */
export interface Caught {
  error: unknown;
  at: number;
  /** What the app says of it where it goes on: a constant that `knownMessage` lists. */
  message?: string | undefined;
  /** The pattern of the address, never the address. */
  route?: string | undefined;
  /** The lock was shut. Until the app knows, it is. */
  closed: boolean;
  /** Heard from the whole page, where extensions run as well. */
  loose: boolean;
}

const on = !!import.meta.env.VITE_SENTRY_DSN;

/** What the screen was when it happened. Filled in by `main.ts`. */
export const seen: { route(): string | undefined; closed(): boolean } = {
  route: () => undefined,
  closed: () => true,
};

let early: Caught[] = [];
let tell = (one: Caught): void => void (early.length < 10 && early.push(one));

export function caught(error: unknown, message?: string, loose = false): void {
  if (on)
    tell({ error, message, at: Date.now(), route: seen.route(), closed: seen.closed(), loose });
}

/** From now on `next` is told, beginning with what was heard so far. */
export function takeCaught(next: (one: Caught) => void): void {
  tell = next;
  early.forEach(next);
  early = [];
}

if (on) {
  addEventListener('error', ({ error }) => error && caught(error, undefined, true));
  addEventListener('unhandledrejection', ({ reason }) => caught(reason, undefined, true));
}
