import { onScopeDispose, watch } from 'vue';

/** Two taps closer than this are one gesture. */
export const DOUBLE_TAP_MS = 350;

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
 * With `only` it is one way: just a tap with that aim is let go, whatever comes
 * right after it goes through.
 */
export function doubleTapGuard(
  aim: (event: MouseEvent) => string | null | undefined,
  only?: string,
): (event: MouseEvent) => void {
  let last = { aim: '', at: Number.NEGATIVE_INFINITY };
  return (event) => {
    const now = aim(event);
    if (!now || event.detail === 0) return;
    const at = performance.now();
    const stray =
      now !== last.aim && at - last.at < DOUBLE_TAP_MS && (only === undefined || now === only);
    last = { aim: stray ? last.aim : now, at };
    if (!stray) return;
    event.preventDefault();
    event.stopPropagation();
  };
}

/** In CSS px, the least a target measures: taps closer than this are in one place. */
const ONE_PLACE = 44;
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
export function usePressBegan(watching: () => boolean): () => number {
  let first = 0;
  let last = Number.NEGATIVE_INFINITY;
  let x = 0;
  let y = 0;
  function tapped(event: PointerEvent) {
    const at = event.timeStamp;
    const near = Math.hypot(event.clientX - x, event.clientY - y) < ONE_PLACE;
    if (!near || at - last >= DOUBLE_TAP_MS) first = at;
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
  return () => {
    const now = performance.now();
    return now - last < TAP_LASTS ? first : now;
  };
}
