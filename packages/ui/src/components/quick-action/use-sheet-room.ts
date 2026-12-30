import { nextTick, onScopeDispose, ref, watch, type Ref } from 'vue';
import { useVueSonner } from 'vue-sonner';

/** What a sheet leaves of the page above it, so that it still reads as one. */
const ABOVE = 8;
/** The same as `92dvh`, which is what the sheet is capped at with no keyboard. */
const SHARE = 0.92;
/** The most of the sheet its button may hold before there is no room to write above it. */
const BUTTON_SHARE = 0.4;
/** In `rem`: with less than this over the keyboard, the name and the kinds share one line. */
const TIGHT = 26;
/** A toast takes no more of the sheet than leaves it this: a field and what is typed in it. */
const LEAST = 200;
/** How many frames the panel is given to take its new height. */
const FRAMES = 60;
/** In ms: by then a toast is drawn, or marked as leaving. */
const DRAWN = 80;
/** In ms: and by then it has left. */
const LEFT = 400;

/**
 * How far down the window the toasts reach, 0 with none. By their place and
 * their height and not by where they are drawn: they are still sliding in.
 */
function toastEdge(): number {
  let edge = 0;
  for (const one of document.querySelectorAll<HTMLElement>(
    '[data-sonner-toast]:not([data-removed="true"]):not([data-visible="false"])',
  )) {
    const top = one.closest('[data-sonner-toaster]')?.getBoundingClientRect().top ?? 0;
    edge = Math.max(edge, top + one.offsetHeight);
  }
  return edge;
}

/**
 * Where a sheet at the bottom of the screen has to stand while the keyboard is
 * up. A phone lays the keyboard over the page and tells nobody but
 * `visualViewport`: `dvh` and `bottom: 0` still mean the whole screen, so the
 * lower half of the sheet, its button first, would be under the keys (Q-8).
 *
 * `under` is how much of the screen is covered from below, `room` is how tall
 * the sheet may be. `whole` is for a small phone with large text: once the
 * button would take more than its share of that, it goes back into the flow and
 * the sheet scrolls as one. `keyboard` and `tight` are for what stands over the
 * fields: with the keys up it gives its room to them.
 *
 * A toast that comes while the sheet is open, or was a failure and stays, is at
 * the top of the window. The sheet stands under it: its name is not covered.
 */
export function useSheetRoom(
  open: () => boolean,
  panel: () => HTMLElement | null,
  rowAmounts = false,
): {
  under: Ref<number>;
  room: Ref<number | undefined>;
  whole: Ref<boolean>;
  keyboard: Ref<boolean>;
  tight: Ref<boolean>;
} {
  const under = ref(0);
  const room = ref<number>();
  const whole = ref(false);
  const keyboard = ref(false);
  const tight = ref(false);
  let release: (() => void) | undefined;
  let toShow = false;
  let rowSpace = 0;
  /** How far down the toasts reach, as `lookAtToasts` last saw it. */
  let edge = 0;

  /*
   * The field being typed in may have ended up behind the button. The motion
   * writes the new height on a frame of its own, and a tap while the sheet is
   * still coming up makes it later yet. Looked at before that, the panel is taller
   * than the screen and all of it would be scrolled for nothing. So this waits
   * for the panel to fit, and is done once per move: afterwards the scroll is the
   * person's.
   */
  function showField(tries = FRAMES) {
    if (!toShow) return;
    const sheet = panel();
    if (sheet && tries > 0 && sheet.offsetHeight > (room.value ?? Infinity) + 1)
      return void requestAnimationFrame(() => showField(tries - 1));
    toShow = false;
    const at = document.activeElement;
    if (!at || !sheet?.contains(at)) return;
    const field = at.closest('[data-field-shell]') ?? at;
    /* The account list above a tapped amount shrinks as the keys rise. Align
     * the amount at the bottom to bring the list and the kinds back into view. */
    const above =
      keyboard.value &&
      field.matches('[data-slot="quick-action-amount"]') &&
      sheet.querySelector('[data-slot="quick-action-accounts"]');
    field.scrollIntoView({ block: above ? 'end' : 'nearest' });
  }

  function measure() {
    const screen = window.visualViewport;
    /* Zoomed in by two fingers, the visible part is smaller and there is no keyboard. */
    const covered =
      screen && screen.scale <= 1.01
        ? Math.max(0, Math.round(window.innerHeight - screen.height - screen.offsetTop))
        : 0;
    const moved = covered !== under.value;
    under.value = covered;
    const visible = window.innerHeight - covered - (covered && screen ? screen.offsetTop : 0);
    const most = covered ? visible - ABOVE : visible * SHARE;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const limit = edge
      ? Math.min(most, Math.max(window.innerHeight - covered - edge - ABOVE, LEAST))
      : most;
    room.value = covered || limit < most ? limit : undefined;
    keyboard.value = covered > 0;
    tight.value = covered > 0 && most < TIGHT * rem;
    const footer = panel()?.querySelector<HTMLElement>('[data-slot="quick-action-footer"]');
    // A row needs only its input to fit above the total and the actions.
    const bottom = footer?.offsetHeight ?? 0;
    whole.value = rowAmounts ? limit - bottom < 4 * rem : bottom > limit * BUTTON_SHARE;
    // A warning can grow below a focused amount without the keyboard moving.
    const resized = rowAmounts && rowSpace !== limit - bottom;
    rowSpace = limit - bottom;
    if (!moved && !(resized && covered && document.activeElement?.matches('input'))) return;
    toShow = true;
    /* Two frames: the first is the motion's, the second has the layout it left. */
    requestAnimationFrame(() => requestAnimationFrame(() => showField()));
  }

  function hold() {
    const screen = window.visualViewport;
    const size = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    screen?.addEventListener('resize', measure);
    screen?.addEventListener('scroll', measure);
    window.addEventListener('resize', measure);
    release = () => {
      size?.disconnect();
      screen?.removeEventListener('resize', measure);
      screen?.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      release = undefined;
    };
    measure();
    /* The panel is teleported, so it is there a tick later; its text can grow while it is open. */
    void nextTick(() => {
      const footer = panel()?.querySelector('[data-slot="quick-action-footer"]');
      if (release && footer) size?.observe(footer);
      measure();
    });
  }

  /*
   * The toaster draws one a moment after it is raised, and one that is dismissed
   * stays in the document for as long as it slides away. So the look is taken a
   * little later, and once more when whatever was leaving has left: measured on
   * its way out, a toast would keep the sheet low for good. It is marked as
   * leaving two frames later, and a busy machine is late with those, so a look
   * waits for two as well: a sheet lowered for a moment is left scrolled. What is there is
   * asked of the document: the list knows nothing of a toast older than the
   * sheet, and only tells that something has changed.
   */
  const { activeToasts } = useVueSonner();
  let looks: ReturnType<typeof setTimeout>[] = [];
  function look() {
    if (!release) return;
    edge = toastEdge();
    measure();
  }
  const inTwoFrames = (then: () => void) =>
    requestAnimationFrame(() => requestAnimationFrame(then));
  function lookAtToasts() {
    looks.forEach(clearTimeout);
    looks = [DRAWN, LEFT].map((ms) => setTimeout(() => inTwoFrames(look), ms));
  }
  onScopeDispose(() => looks.forEach(clearTimeout));
  watch(activeToasts, lookAtToasts);

  watch(
    open,
    (now) => {
      if (!now) return release?.();
      edge = 0;
      hold();
      lookAtToasts();
    },
    { immediate: true },
  );
  onScopeDispose(() => release?.());
  return { under, room, whole, keyboard, tight };
}
