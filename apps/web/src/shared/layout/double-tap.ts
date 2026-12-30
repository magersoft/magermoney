import { getCurrentScope, onScopeDispose, watch } from 'vue';

/** Two taps closer than this are one gesture. */
export const DOUBLE_TAP_MS = 350;
/** In CSS px, the least a target measures: taps closer than this are in one place. */
const ONE_PLACE = 44;
type Place = { x: number; y: number };
const isNear = (event: MouseEvent, { x, y }: Place) =>
  Math.hypot(event.clientX - x, event.clientY - y) < ONE_PLACE;

/**
 * Lets a tap go when it lands on something else than the one before it did, a
 * moment earlier: the screen or the list has moved under the finger, and nobody
 * chose what stands there now. It goes on the common parent as
 * `@click.capture`. `aim` says what a tap was meant for: the row, the screen;
 * nothing where there is nothing to protect.
 *
 * Only a pointer has this trouble (`detail` counts its clicks): the keyboard
 * goes with what it is on. A tap that was let go still belongs to the gesture,
 * so a third one does not get through either.
 *
 * A gesture stays in one place and has nothing in between. A tap somewhere else or a
 * key is another thing done on purpose, wherever on the page it was, and what comes
 * after it is meant however soon it comes. Hence the listeners on the window, for as
 * long as the component that made the guard is there.
 *
 * With `only` it is one way: just a tap with that aim is let go, whatever comes
 * right after it goes through.
 *
 * How far apart two taps are is asked twice, of the finger and of the page, and the
 * shorter answer counts. On a busy page a quick second tap is heard late, and one made
 * right after a late first one is on something nobody has seen yet.
 */
export function doubleTapGuard(
  aim: (event: MouseEvent) => string | null | undefined,
  only?: string,
): (event: MouseEvent) => void {
  let last = { aim: '', at: Number.NEGATIVE_INFINITY, heard: Number.NEGATIVE_INFINITY, x: 0, y: 0 };
  const forget = () => (last.at = last.heard = Number.NEGATIVE_INFINITY);
  const isSoon = (event: MouseEvent) =>
    Math.min(event.timeStamp - last.at, performance.now() - last.heard) < DOUBLE_TAP_MS;
  /*
   * A button that goes away under the finger gives no click, and the gesture goes on through
   * that tap: its release stands for the click. Whether there was none is known by the next
   * press, and only then does it count. A touch that became a scroll is no tap at all.
   */
  let held = false;
  let released: { at: number; heard: number } | undefined;
  const pressed = (event: PointerEvent) => {
    if (released) Object.assign(last, released);
    released = undefined;
    held = isNear(event, last) && isSoon(event);
    if (!isNear(event, last)) forget();
  };
  const lifted = (event: PointerEvent) => {
    if (held && isNear(event, last)) released = { at: event.timeStamp, heard: performance.now() };
    held = false;
  };
  const scrolled = () => void (held = false);
  const clicked = () => void (released = undefined);
  const typed = () => {
    released = undefined;
    forget();
  };
  const listeners = {
    pointerdown: pressed,
    pointerup: lifted,
    pointercancel: scrolled,
    click: clicked,
    keydown: typed,
  };
  if (getCurrentScope()) {
    for (const [name, on] of Object.entries(listeners))
      window.addEventListener(name, on as EventListener, true);
    onScopeDispose(() => {
      for (const [name, on] of Object.entries(listeners))
        window.removeEventListener(name, on as EventListener, true);
    });
  }
  return (event) => {
    const now = aim(event);
    if (!now || event.detail === 0) return;
    const stray =
      now !== last.aim &&
      isSoon(event) &&
      isNear(event, last) &&
      (only === undefined || now === only);
    last = {
      aim: stray ? last.aim : now,
      at: event.timeStamp,
      heard: performance.now(),
      x: event.clientX,
      y: event.clientY,
    };
    if (!stray) return;
    event.preventDefault();
    event.stopPropagation();
  };
}

/** A tap ends in its click well within this. A click later than that came some other way. */
const TAP_LASTS = 1000;

/**
 * When the press in hand began, for a screen that changes under the finger and
 * asks its next question in the same place. Taps that follow one another as fast
 * as a double one are one press however many they are, and it began with the first
 * of them: nobody has read anything in between. A tap by itself, a key and a screen
 * reader began now.
 *
 * It goes by the time of the event, not of its handler: taps wait in line while
 * the page is busy with the very change they were too early for.
 */
export function usePressBegan(watching: () => boolean): (withoutTap?: number) => number {
  let first = 0;
  let last = Number.NEGATIVE_INFINITY;
  let x = 0;
  let y = 0;
  function tapped(event: PointerEvent) {
    const at = event.timeStamp;
    if (!isNear(event, { x, y }) || at - last >= DOUBLE_TAP_MS) first = at;
    last = at;
    x = event.clientX;
    y = event.clientY;
  }
  const typed = () => (last = Number.NEGATIVE_INFINITY);
  function stop() {
    window.removeEventListener('pointerdown', tapped, true);
    window.removeEventListener('keydown', typed, true);
  }
  watch(
    watching,
    (now) => {
      stop();
      if (!now) return;
      window.addEventListener('pointerdown', tapped, true);
      window.addEventListener('keydown', typed, true);
    },
    { immediate: true },
  );
  onScopeDispose(stop);
  return (withoutTap) => {
    const now = performance.now();
    return now - last < TAP_LASTS ? first : (withoutTap ?? now);
  };
}

/** The next sheet can put an exit exactly under a second tap on Save.
 * Keyboard and assistive activation without a pointer have no such risk. */
export function useEarlyTap() {
  const pressBegan = usePressBegan(() => true);
  let arrived = performance.now();
  return {
    shown: () => {
      arrived = performance.now();
    },
    early: () => pressBegan(Infinity) - arrived < DOUBLE_TAP_MS,
  };
}
