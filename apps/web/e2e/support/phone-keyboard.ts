import type { Page } from '@playwright/test';

/**
 * Everything has come to its place. With reduced motion a change is a transition of
 * 0.01 ms: until the next frame the bar is found where it stood. Read a place, scroll by
 * one or tap by one only after this.
 */
export async function pageStands(page: Page) {
  await page.waitForFunction(
    () =>
      parseFloat(document.documentElement.style.getPropertyValue('--top-bar')) ===
        document.querySelector('header')?.offsetHeight &&
      !document.getAnimations().some((move) => move instanceof CSSTransition),
  );
}

/**
 * Larger text for a page with reduced motion. Each element would follow the one around it
 * a frame later, and in WebKit a long page takes seconds to do it, so the text comes first
 * and the reduced motion after it.
 */
export async function textWithReducedMotion(page: Page, size: string) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate((size) => (document.documentElement.style.fontSize = size), size);
  await pageStands(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

/** The page has heard of the keyboard, or that it is gone (0), and stands as that leaves it. */
export async function keyboardStands(page: Page, height: number, moved = 0) {
  await page.waitForFunction(
    ({ height, moved }) => {
      const edge = (name: string) =>
        parseFloat(document.documentElement.style.getPropertyValue(name));
      return edge('--view-top') === moved && edge('--view-top') + edge('--view-bottom') === height;
    },
    { height, moved },
  );
  await pageStands(page);
}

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
