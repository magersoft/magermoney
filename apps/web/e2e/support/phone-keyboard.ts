import type { Page } from '@playwright/test';

/** A phone's keyboard: it covers the page from below and tells only `visualViewport`. */
export async function withKeyboard(page: Page, height: number) {
  await page.addInitScript((covered) => {
    const typing = () => document.activeElement?.matches('input:not([type="datetime-local"])');
    const viewport = Object.defineProperties(new EventTarget(), {
      scale: { value: 1 },
      offsetTop: { value: 0 },
      offsetLeft: { value: 0 },
      width: { get: () => innerWidth },
      height: { get: () => innerHeight - (typing() ? covered : 0) },
    });
    Object.defineProperty(window, 'visualViewport', { value: viewport });
    for (const name of ['focusin', 'focusout'])
      document.addEventListener(name, () =>
        setTimeout(() => viewport.dispatchEvent(new Event('resize'))),
      );
  }, height);
}
