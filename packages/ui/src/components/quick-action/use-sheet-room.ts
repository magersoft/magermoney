import { nextTick, onScopeDispose, ref, watch, type Ref } from 'vue';

/** What a sheet leaves of the page above it, so that it still reads as one. */
const ABOVE = 8;
/** The same as `92dvh`, which is what the sheet is capped at with no keyboard. */
const SHARE = 0.92;
/** The most of the sheet its button may hold before there is no room to write above it. */
const BUTTON_SHARE = 0.4;
/** In `rem`: with less than this over the keyboard, the name and the kinds share one line. */
const TIGHT = 26;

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
 */
export function useSheetRoom(
  open: () => boolean,
  panel: () => HTMLElement | null,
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

  /*
   * The field being typed in may have ended up behind the button. The motion
   * writes the new height on a frame of its own, so this waits for the panel to
   * have it, and is done once per move: afterwards the scroll is the person's.
   */
  function showField() {
    if (!toShow) return;
    toShow = false;
    const at = document.activeElement;
    if (at && panel()?.contains(at))
      (at.closest('[data-field-shell]') ?? at).scrollIntoView({ block: 'nearest' });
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
    const limit = covered ? visible - ABOVE : visible * SHARE;
    room.value = covered ? limit : undefined;
    keyboard.value = covered > 0;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    tight.value = covered > 0 && limit < TIGHT * rem;
    const footer = panel()?.querySelector<HTMLElement>('[data-slot="quick-action-footer"]');
    whole.value = (footer?.offsetHeight ?? 0) > limit * BUTTON_SHARE;
    if (!moved) return;
    toShow = true;
    /* Two frames: the first is the motion's, the second has the layout it left. */
    requestAnimationFrame(() => requestAnimationFrame(showField));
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

  watch(open, (now) => (now ? hold() : release?.()), { immediate: true });
  onScopeDispose(() => release?.());
  return { under, room, whole, keyboard, tight };
}
