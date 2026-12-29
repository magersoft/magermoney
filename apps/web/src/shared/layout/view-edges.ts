import { onMounted, onScopeDispose } from 'vue';

/**
 * How much of the page a phone's keyboard has taken, for what has to stay in sight
 * over it. The keyboard is laid over the page: `sticky` and `fixed` still mean the
 * whole screen, whose top iOS moves out of sight to show the field, and only
 * `visualViewport` tells. `--view-top` is how far that top has gone, `--view-bottom`
 * how much is covered below; both are 0 with no keyboard.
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
  });
}

/** Whether a keyboard lies over the page now, as measured above. */
export const keyboardUp = (): boolean =>
  parseFloat(document.documentElement.style.getPropertyValue('--view-bottom')) > 0;
