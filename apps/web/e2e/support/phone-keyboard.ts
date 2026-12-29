import type { Page } from '@playwright/test';

/**
 * A phone's keyboard: it covers the page from below and tells only `visualViewport`.
 * `moved` is how far iOS then moves the top of the page out of sight to show the field.
 */
export async function withKeyboard(page: Page, height: number, moved = 0) {
  await page.addInitScript(
    ({ covered, top }) => {
      const typing = () => document.activeElement?.matches('input:not([type="datetime-local"])');
      const viewport = Object.defineProperties(new EventTarget(), {
        scale: { value: 1 },
        offsetTop: { get: () => (typing() ? top : 0) },
        offsetLeft: { value: 0 },
        width: { get: () => innerWidth },
        height: { get: () => innerHeight - (typing() ? covered : 0) },
      });
      Object.defineProperty(window, 'visualViewport', { value: viewport });
      for (const name of ['focusin', 'focusout'])
        document.addEventListener(name, () =>
          setTimeout(() => viewport.dispatchEvent(new Event('resize'))),
        );
    },
    { covered: height, top: moved },
  );
}
