/**
 * A router whose address is the one of the screen, however fast Back is pressed.
 *
 * A browser tells of a Back once it is made. A move that is refused, by a form
 * with something written in it, is therefore made and then undone, and until it
 * is undone the page stands at an address that is not its own. vue-router asks
 * for the way back by a number of steps and lets the next event pass as the
 * answer. A second Back at that moment is taken for that answer, or takes the
 * way back away: the form stays on the screen under the address of another one,
 * and the next Back leaves it with no question (TASK-186).
 *
 * Here the way back leads to an entry and not over a number of steps, and is
 * asked for again until the page is there. What comes in the meantime is part of
 * the move that was refused.
 */
import { createRouter, type Router, type RouterHistory, type RouterOptions } from 'vue-router';

type Listener = Parameters<RouterHistory['listen']>[0];
type Move = Parameters<Listener>[2];

/** Longer than a step takes on a slow phone, and twice as long before each next one. */
const LOST = 250;
/** A browser that will not go back is not asked for ever: the next move is measured from the screen all the same. */
const TRIES = 4;
/** How long a step that was given up for lost may still come, and lead past the screen (TASK-187). */
const LATE = 2000;

export function createSteadyRouter(options: RouterOptions): Router {
  const browser = options.history;
  const position = () => Number(browser.state.position);
  /** The entry of the screen that is shown. */
  let here = position();
  /** The entry the page was at before the move it is told of. */
  let at = here;
  let returning = false;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Asked for on the way back, and made from there. */
  let next = 0;
  /** Steps on their way: asked for and not made yet. */
  let coming = 0;
  /** Which way a step would lead that nobody waits for any more. */
  let late = 0;
  let forget: ReturnType<typeof setTimeout> | undefined;

  function giveUp(): void {
    if (!coming) return;
    late = Math.sign(coming);
    coming = 0;
    clearTimeout(forget);
    forget = setTimeout(() => (late = 0), LATE);
  }
  function stop(): void {
    returning = false;
    clearTimeout(timer);
    next = 0;
    giveUp();
  }
  function askAgain(): void {
    tries += 1;
    giveUp();
    goHome();
  }
  function goHome(): void {
    clearTimeout(timer);
    if (position() !== here && tries < TRIES) {
      timer = setTimeout(askAgain, LOST * 2 ** tries);
      const steps = here - position() - coming;
      coming += steps;
      if (steps) browser.go(steps);
      return;
    }
    const after = next;
    stop();
    if (after) browser.go(after);
  }

  const heard = new Set<Listener>();
  browser.listen((to, from, { type }) => {
    const moved = position() - at;
    at = position();
    /* A step the other way is the person's, and those on their way are still to come. */
    if (moved * coming > 0) coming -= moved;
    const delta = at - here;
    if (returning || (tries < TRIES && delta * late > 0)) {
      returning = true;
      return goHome();
    }
    const direction = (delta > 0 ? 'forward' : delta ? 'back' : '') as Move['direction'];
    for (const each of heard) each(to, from, { type, delta, direction });
  });

  const history: RouterHistory = Object.assign(Object.create(browser) as RouterHistory, {
    listen(run: Listener) {
      heard.add(run);
      return () => heard.delete(run);
    },
    go(delta: number, tell = true) {
      if (!tell) {
        /* The router takes a refused move back, and this is the only thing it asks for quietly. */
        returning = true;
        tries = 0;
        goHome();
      } else if (returning) next = delta;
      else browser.go(delta);
    },
    /* A screen opened from here on is the one to be at. */
    push(...entry: Parameters<RouterHistory['push']>) {
      stop();
      browser.push(...entry);
    },
    replace(...entry: Parameters<RouterHistory['replace']>) {
      stop();
      browser.replace(...entry);
    },
    destroy() {
      stop();
      heard.clear();
      browser.destroy();
    },
  });

  const router = createRouter({ ...options, history });
  router.afterEach((_to, _from, failure) => {
    if (!failure) here = position();
  });
  return router;
}
