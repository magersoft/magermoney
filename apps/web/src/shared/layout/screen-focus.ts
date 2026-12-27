import { nextTick, onScopeDispose } from 'vue';
import { useRouter, type RouteLocationNormalized } from 'vue-router';

/**
 * Where focus goes when the screen changes.
 *
 * A page load starts a screen reader at the top of the new page. A routed
 * screen replaces the old one under the person's feet instead: the link they
 * pressed goes with the old screen, focus falls back to the document, and the
 * reader says nothing at all. So after a move to another screen focus goes to
 * that screen's heading, and the reader names the screen the way a page load
 * would have.
 *
 * The heading is the screen's `h1` inside `<main>`. On a phone it is
 * `sr-only` — the bar shows the name to the eye — and it can still take
 * focus: the reader reads it, and the next Tab goes to the first control
 * after it. It is not a control, so it gets `tabindex="-1"` (reachable from
 * code, never a Tab stop) and no focus ring.
 *
 * Three moves are not a new screen, and leave focus alone or put it back:
 *
 * - Only the query or the hash changed — a filter, a segment of the plan. The
 *   screen is the one the person is working in, and focus stays on whatever
 *   they used to change it.
 * - Back or forward. The person returns to a screen they were on, so focus
 *   returns to the link they left it by, where they were in the list. If that
 *   link is not there any more, or they left by the tab bar, the heading.
 * - The screen took focus itself (a sheet opened by the route, a form that
 *   puts the cursor in its first field), or the person moved it while the
 *   screen was arriving. Whoever put it there knew better.
 *
 * Called once, from the composition root's view, after the first navigation
 * has settled: a cold start is a page load, and the browser already starts it
 * at the top.
 */

/**
 * How long a screen gets to show its heading. Screens are fetched on first use
 * and some draw their heading only once their data is in; past this the
 * screen has nothing to name itself with — a load that failed, an id that is
 * gone — and focus goes to the main area instead of staying nowhere.
 */
export const HEADING_WAIT_MS = 3000;

/** Screens whose way out is remembered for the way back; the oldest is forgotten first. */
const REMEMBERED = 50;

const leaf = (route: RouteLocationNormalized) => route.matched[route.matched.length - 1];

/** The same screen: one route, the same params. Another account is another screen; a filter is not. */
function sameScreen(to: RouteLocationNormalized, from: RouteLocationNormalized): boolean {
  return leaf(to) === leaf(from) && JSON.stringify(to.params) === JSON.stringify(from.params);
}

/**
 * The address of the screen's link that has focus. The element itself goes
 * with the screen; its address is what finds the same link when the screen is
 * drawn again. Only links inside the screen: the tab bar is the same on every
 * screen, so focus there says nothing about where the person is.
 */
function focusedLink(): string | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLAnchorElement) || !el.closest('main')) return null;
  return el.getAttribute('href');
}

function linkTo(href: string, main: Element): HTMLAnchorElement | undefined {
  return Array.from(main.querySelectorAll('a')).find((a) => a.getAttribute('href') === href);
}

/** Focus for an element that is not a control: from code only, and without scrolling to it. */
export function focusQuietly(el: HTMLElement): void {
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
}

export function useScreenFocus({
  wait = HEADING_WAIT_MS,
  /** The screen is off the page, behind the device lock: a move there takes no focus. */
  withheld = () => false,
}: { wait?: number; withheld?: () => boolean } = {}): {
  /** A screen has appeared without a move to it: focus goes to its heading. */
  arrive: () => void;
} {
  const router = useRouter();
  /** For each screen, by its full address, the link the person left it by. */
  const leftBy = new Map<string, string>();
  let popped = false;
  let cancel: (() => void) | undefined;

  function remember(path: string): void {
    const href = focusedLink();
    leftBy.delete(path);
    if (href === null) return;
    leftBy.set(path, href);
    const oldest = leftBy.keys().next();
    if (leftBy.size > REMEMBERED && !oldest.done) leftBy.delete(oldest.value);
  }

  /**
   * Waits for the arriving screen to show its heading, then focuses it — or the
   * link the person comes back to. Returns what stops the wait.
   */
  function settle(href: string | undefined): () => void {
    /* Still on the old screen: whatever has focus now is about to be removed with it. */
    const before = document.activeElement;
    let done = false;
    const observer = new MutationObserver(attempt);
    const timer = setTimeout(giveUp, wait);

    function stop(): void {
      done = true;
      observer.disconnect();
      clearTimeout(timer);
    }

    /** Someone else put focus somewhere real since the move: the screen, a sheet, the person. */
    function taken(): boolean {
      const now = document.activeElement;
      return now !== null && now !== document.body && now !== before && now.isConnected;
    }

    function attempt(): void {
      if (done) return;
      if (taken()) return stop();
      const main = document.querySelector('main');
      const heading = main?.querySelector('h1');
      if (!main || !heading) return;
      stop();
      const link = href === undefined ? undefined : linkTo(href, main);
      // The link may sit further down a list than the window shows: let focus bring it into view.
      if (link) link.focus();
      else focusQuietly(heading);
    }

    function giveUp(): void {
      if (done) return;
      stop();
      const main = document.querySelector('main');
      if (main && !taken()) focusQuietly(main);
    }

    // After the flush that swaps the screens: until then the old heading is the one in the document.
    void nextTick(() => {
      attempt();
      if (!done) observer.observe(document.body, { childList: true, subtree: true });
    });
    return stop;
  }

  // Called by the history on back and forward only; a push or a replace never reaches it.
  const stopListening = router.options.history.listen(() => {
    popped = true;
  });

  const stopAfterEach = router.afterEach((to, from, failure) => {
    const back = popped;
    popped = false;
    if (failure || sameScreen(to, from)) return;
    remember(from.fullPath);
    cancel?.();
    if (withheld()) return;
    cancel = settle(back ? leftBy.get(to.fullPath) : undefined);
  });

  onScopeDispose(() => {
    stopListening();
    stopAfterEach();
    cancel?.();
  });

  return {
    arrive() {
      cancel?.();
      cancel = settle(undefined);
    },
  };
}
