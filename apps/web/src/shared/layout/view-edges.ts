import { onMounted, onScopeDispose, shallowReadonly, shallowRef } from 'vue';

/**
 * How much of the page a phone's keyboard has taken, for what has to stay in sight
 * over it. The keyboard is laid over the page: `sticky` and `fixed` still mean the
 * whole screen, whose top iOS moves out of sight to show the field, and only
 * `visualViewport` tells. `--view-top` is how far that top has gone, `--view-bottom`
 * how much is covered below; both are 0 with no keyboard. iOS shares what the keyboard
 * takes between the two as it likes, so whether there is one is told by their sum:
 * `data-keyboard`. The pill gives its place up then (`BottomNav`).
 */
export function useViewEdges(): void {
  const root = document.documentElement;
  const screen = window.visualViewport;
  function measure() {
    if (!screen) return;
    /* Zoomed in by two fingers, the visible part is smaller and there is no keyboard. */
    const whole = screen.scale > 1.01;
    const top = whole ? 0 : Math.max(0, Math.round(screen.offsetTop));
    const under = whole ? 0 : Math.round(window.innerHeight - screen.height - screen.offsetTop);
    root.style.setProperty('--view-top', `${top}px`);
    root.style.setProperty('--view-bottom', `${Math.max(0, under)}px`);
    root.toggleAttribute('data-keyboard', top + under > KEYBOARD);
    height.value = whole ? window.innerHeight : screen.height;
  }
  onMounted(() => {
    screen?.addEventListener('resize', measure);
    screen?.addEventListener('scroll', measure);
    measure();
  });
  onScopeDispose(() => {
    screen?.removeEventListener('resize', measure);
    screen?.removeEventListener('scroll', measure);
    for (const edge of ['--view-top', '--view-bottom']) root.style.removeProperty(edge);
    root.removeAttribute('data-keyboard');
  });
}

const height = shallowRef(0);

/** How high the part of the screen in sight is. It changes once the edges have been measured. */
export const seenHeight = shallowReadonly(height);

/** A keyboard takes more than this of the screen, in px; what a browser adds of its own takes less. */
const KEYBOARD = 100;

/** Whether a keyboard lies over the page now, as measured above. */
export const keyboardUp = (): boolean => document.documentElement.hasAttribute('data-keyboard');

/**
 * How much of the page is seen between what stands at its top and the place an element
 * is held at above the lower edge, in px. The element says that place in its `bottom`,
 * whether it is held there now or not.
 */
export const roomOver = (held: Element): number =>
  window.innerHeight -
  (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) -
  (parseFloat(getComputedStyle(held).bottom) || 0);
