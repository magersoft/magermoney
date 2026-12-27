/**
 * Drag a bottom sheet down to close it — what every phone has taught a thumb to
 * try first. Escape, the × and the click outside stay the ways in for a
 * keyboard and a mouse; this is the shortcut for a finger, never the only exit.
 *
 * Touch only, like `PullToRefresh`: a mouse has the × and the backdrop, and a
 * drag with it would fight text selection. The gesture arms on a downward drag
 * only while whatever scrolls under the finger is at its top, so a long sheet
 * scrolls as it always did and closes only once it is back at its first line.
 * A drag that starts in a field belongs to the field, its name included: the
 * finger there is placing the cursor or reaching for the keys.
 *
 * What has been typed is only in the sheet, and closing loses it. So from the
 * first letter on the sheet is let go of by its handle alone — the grip, the
 * heading, the strip they stand in — and only when it is pulled the whole way:
 * a flick is as likely a slip.
 *
 * Taken away rather than let go of (a second finger, a call, a system
 * gesture), the sheet settles back wherever it was: nobody asked to close it.
 *
 * On release the sheet either slides the rest of the way out and then asks to
 * close, or settles back. Both ride the motion tokens, which fall to zero when
 * reduced motion is asked for, so the sheet then simply goes or simply stays.
 */
import { onBeforeUnmount, toValue, type MaybeRefOrGetter } from 'vue';
import { atTop, scrollableAncestor } from '../pull-to-refresh/pull';
import { swipeOutcome } from './swipe';

/** Travel before the gesture decides whether it is ours: a tap wobbles. */
const SLOP = 6;
/** How long the slide out and the settle back take, as the tokens say. */
const DURATION_MS = 240;
const TRANSITION = 'transform var(--mm-duration-base, 240ms) var(--ease-out-quart, ease-out)';

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** What a person writes in, and what stands in its place while amounts are hidden. */
const NOT_WRITTEN_IN = ['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'hidden', 'file']
  .map((type) => `:not([type="${type}"])`)
  .join('');
const FIELD = `input${NOT_WRITTEN_IN}, select, textarea, [contenteditable=""], [contenteditable="true"], [data-slot="hidden-field"]`;

/** What the sheet is held by, wherever it is: the grip itself is 4px high. */
const HANDLE =
  '[data-slot="sheet-grip"], [data-slot="sheet-header"], [data-slot="sheet-title"], header';
const HANDLE_STRIP = 44;

/** On a field, on its name, or inside its frame. */
function onField(from: Element): boolean {
  if (from.closest(`${FIELD}, [data-swipe-ignore]`)) return true;
  const label = from.closest('label');
  return Boolean(
    label?.control?.matches(FIELD) ||
    label?.querySelector(FIELD) ||
    from.closest('[data-field-shell]')?.querySelector(FIELD),
  );
}

type Field = HTMLInputElement | HTMLTextAreaElement;
/** A search is typed anew in a second; anything else would be missed. */
const KEPT = `input:not([type="search"])${NOT_WRITTEN_IN}, textarea`;
/**
 * The fields something was written in since their sheet was opened. Only the
 * person takes one back, by erasing it: a field that the sheet has emptied or
 * taken away (another kind of operation, hidden amounts) leaves what was typed
 * in the draft.
 */
const written = new WeakMap<HTMLElement, Set<Field>>();
/** What stood in a field when it was first seen, for a value put there by a button. */
const firstSeen = new WeakMap<Field, string>();

function noteWritten(sheet: HTMLElement, field: Field) {
  if (!written.has(sheet)) written.set(sheet, new Set());
  written.get(sheet)!.add(field);
}

/** A press that fills a field in is a touch first, so looking at each touch is enough. */
function lookAtFields(sheet: HTMLElement) {
  for (const field of sheet.querySelectorAll<Field>(KEPT)) {
    const before = firstSeen.get(field);
    if (before === undefined) firstSeen.set(field, field.value);
    else if (field.value && before !== field.value) noteWritten(sheet, field);
  }
}

/** Keyed by event name, as `v-on="…"` takes them. */
export interface SwipeHandlers {
  touchstart: (e: TouchEvent) => void;
  touchmove: (e: TouchEvent) => void;
  touchend: () => void;
  touchcancel: () => void;
  input: (e: Event) => void;
}

/**
 * The handlers go on the sheet itself, in its template: `v-on="swipe"`. The
 * sheet is whatever element they are bound to, read from the event, so there
 * is no template ref to chase through a library's component — reka's parts
 * render through a presence wrapper whose `$el` is not the panel when a ref is
 * first read, and a gesture bound to that silently never arms. A listener
 * declared in the template is not passive, which is what lets a drag that has
 * become ours win over the scroll.
 */
export function useSwipeDismiss(
  onDismiss: () => void,
  options: { disabled?: MaybeRefOrGetter<boolean> } = {},
): SwipeHandlers {
  let sheet: HTMLElement | null = null;
  let startX = 0;
  let startY: number | null = null;
  let lastY = 0;
  let lastT = 0;
  let velocity = 0;
  let dragging = false;
  /** Something would be lost, so a flick is not enough. */
  let careful = false;
  let scroller: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settling: ReturnType<typeof setTimeout> | undefined;

  function reset() {
    startY = null;
    dragging = false;
    velocity = 0;
  }

  function settle(el: HTMLElement) {
    const duration = reducedMotion() ? 0 : DURATION_MS;
    el.style.transition = duration ? TRANSITION : 'none';
    el.style.transform = '';
    settling = setTimeout(() => (el.style.transition = ''), duration);
  }

  /** The drag was ended by something other than letting go, so nobody has said «close». */
  function interrupted() {
    if (dragging && sheet) settle(sheet);
    reset();
  }

  function onTouchstart(e: TouchEvent) {
    /* A second finger: what it starts is not a drag, and the one under way has to end somewhere. */
    if (dragging) return interrupted();
    const touch = e.touches[0];
    sheet = e.currentTarget as HTMLElement | null;
    if (!sheet || !touch || e.touches.length > 1 || toValue(options.disabled)) return reset();
    lookAtFields(sheet);
    const from = e.target as Element;
    if (onField(from)) return reset();
    const byHandle =
      from.closest(HANDLE) !== null ||
      touch.clientY - sheet.getBoundingClientRect().top <= HANDLE_STRIP;
    careful = Boolean(written.get(sheet)?.size);
    if (careful && !byHandle) return reset();
    scroller = scrollableAncestor(from);
    /* A scroller outside the sheet is the page behind it, which is not ours to ask. */
    if (scroller && !sheet.contains(scroller)) scroller = null;
    /* A button under the fields does not scroll itself, but the sheet is not at its top either. */
    if (!scroller && !byHandle)
      scroller =
        [...sheet.querySelectorAll('*')].find((el) => el.scrollTop > 0 && !el.matches(FIELD)) ??
        null;
    startX = touch.clientX;
    startY = touch.clientY;
    lastY = touch.clientY;
    lastT = e.timeStamp || performance.now();
    velocity = 0;
    dragging = false;
  }

  function onTouchmove(e: TouchEvent) {
    const touch = e.touches[0];
    if (startY === null || !sheet || !touch) return;
    const dy = touch.clientY - startY;
    const dx = touch.clientX - startX;

    if (!dragging) {
      if (Math.abs(dy) < SLOP && Math.abs(dx) < SLOP) return;
      /* Up, sideways, or a scroller with somewhere to go: not a dismissal. */
      const ours = dy > 0 && Math.abs(dy) > Math.abs(dx) && (!scroller || atTop(scroller));
      if (!ours) return reset();
      dragging = true;
      clearTimeout(settling);
      sheet.style.transition = 'none';
    }

    if (e.cancelable) e.preventDefault();
    const now = e.timeStamp || performance.now();
    const dt = now - lastT;
    if (dt > 0) velocity = (touch.clientY - lastY) / dt;
    lastY = touch.clientY;
    lastT = now;
    sheet.style.transform = `translate3d(0, ${Math.max(0, dy)}px, 0)`;
  }

  function onTouchend() {
    const el = sheet;
    if (!dragging || startY === null || !el) return reset();
    const distance = lastY - startY;
    const height = el.getBoundingClientRect().height;
    const outcome = swipeOutcome({ distance, velocity: careful ? 0 : velocity, height });
    reset();

    if (outcome === 'dismiss') {
      const duration = reducedMotion() ? 0 : DURATION_MS;
      el.style.transition = duration ? TRANSITION : 'none';
      el.style.transform = 'translate3d(0, 100%, 0)';
      /*
       * The sheet has already left the screen, so its own closing animation
       * would only bring it back to slide out a second time.
       */
      timer = setTimeout(() => {
        el.style.animation = 'none';
        onDismiss();
      }, duration);
    } else settle(el);
  }

  function onInput(e: Event) {
    const field = e.target as Element | null;
    if (!field?.matches(KEPT)) return;
    const on = e.currentTarget as HTMLElement;
    if ((field as Field).value) noteWritten(on, field as Field);
    else written.get(on)?.delete(field as Field);
  }

  onBeforeUnmount(() => {
    clearTimeout(timer);
    clearTimeout(settling);
  });

  return {
    touchstart: onTouchstart,
    touchmove: onTouchmove,
    touchend: onTouchend,
    touchcancel: interrupted,
    input: onInput,
  };
}
