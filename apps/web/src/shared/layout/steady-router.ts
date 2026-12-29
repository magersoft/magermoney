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

/**
 * Longer than any step takes: one asked for twice goes too far where a screen is
 * ahead (TASK-187). Nobody waits for it: a way back that a quick step took away
 * is asked for again by the event of that step, and this is only for one that
 * was lost with no event.
 */
const LOST = 1000;
/** A browser that will not go back is not asked for ever: the next move is measured from the screen all the same. */
const TRIES = 8;

export function createSteadyRouter(options: RouterOptions): Router {
  const browser = options.history;
  const position = () => Number(browser.state.position);
  /** The entry of the screen that is shown. */
  let here = position();
  let returning = false;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Asked for on the way back, and made from there. */
  let next = 0;

  function stop(): void {
    returning = false;
    clearTimeout(timer);
    next = 0;
  }
  function goHome(): void {
    clearTimeout(timer);
    const steps = here - position();
    if (steps && tries++ < TRIES) {
      timer = setTimeout(goHome, LOST);
      browser.go(steps);
      return;
    }
    const after = next;
    stop();
    if (after) browser.go(after);
  }

  const heard = new Set<Listener>();
  browser.listen((to, from, { type }) => {
    if (returning) return goHome();
    const delta = position() - here;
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
