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
