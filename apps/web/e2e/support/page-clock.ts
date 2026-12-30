import type { Page } from '@playwright/test';

declare global {
  interface Window {
    /** Time passes on the page's clock at once. */
    passTime(ms: number): Promise<void>;
  }
}

/**
 * Lets a scenario pass the time a page spends waiting instead of sitting through
 * it. `performance.now`, `Date.now` and the timers are the page's own, and until
 * `passTime` is called they run as they do without this. It then moves the clock on
 * in steps, and in each fires what is due: the app counts for itself how long it
 * waited, and only the waiting is cut. A new document starts from its own zero.
 *
 * It lives here and is put in from outside, so nothing of it is in the built app.
 */
export const pageClock = (page: Page) =>
  page.addInitScript(() => {
    const now = performance.now.bind(performance);
    const today = Date.now.bind(Date);
    const later = window.setTimeout.bind(window) as (run: () => void, ms: number) => number;
    const callOff = window.clearTimeout.bind(window);
    const STEP = 250;
    let ahead = 0;
    performance.now = () => now() + ahead;
    Date.now = () => today() + ahead;
    /* An event is read as it comes, so it is ahead by as much. */
    const stamp = Object.getOwnPropertyDescriptor(Event.prototype, 'timeStamp')!.get!;
    Object.defineProperty(Event.prototype, 'timeStamp', {
      configurable: true,
      get() {
        return stamp.call(this) + ahead;
      },
    });

    interface Timer {
      at: number;
      real: number;
      run: () => void;
    }
    const timers = new Map<number, Timer>();
    const arm = (id: number, timer: Timer) =>
      (timer.real = later(
        () => {
          timers.delete(id);
          timer.run();
        },
        Math.max(timer.at - performance.now(), 0),
      ));
    let ids = 1e6;
    window.setTimeout = ((run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
      const id = ids++;
      const timer = { at: performance.now() + ms, real: 0, run: () => run(...args) };
      timers.set(id, timer);
      arm(id, timer);
      return id;
    }) as typeof setTimeout;
    window.clearTimeout = ((id?: number) => {
      callOff(timers.get(id ?? 0)?.real ?? id);
      timers.delete(id ?? 0);
    }) as typeof clearTimeout;
    const every = new Map<number, number>();
    window.setInterval = ((run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
      const id = ids++;
      const again = () => {
        every.set(id, window.setTimeout(again, ms));
        run(...args);
      };
      every.set(id, window.setTimeout(again, ms));
      return id;
    }) as typeof setInterval;
    const callOffAll = window.clearInterval.bind(window);
    window.clearInterval = ((id?: number) => {
      const timer = every.get(id ?? 0);
      every.delete(id ?? 0);
      if (timer === undefined) callOffAll(id);
      else window.clearTimeout(timer);
    }) as typeof clearInterval;

    window.passTime = async (ms) => {
      const until = performance.now() + ms;
      /* What the steps take themselves is part of `ms`: on a slow machine that is seconds. */
      for (let left = ms; left > 0; left = until - performance.now()) {
        ahead += Math.min(left, STEP);
        for (const [id, timer] of [...timers].sort(([, a], [, b]) => a.at - b.at)) {
          if (!timers.has(id)) continue;
          callOff(timer.real);
          arm(id, timer);
        }
        /* What was due has run, and what it set is on the clock. */
        await new Promise<void>((resolve) => later(resolve, 5));
      }
    };
  });
