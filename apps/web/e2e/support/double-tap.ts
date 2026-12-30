import type { Page } from '@playwright/test';

/** As in `shared/layout/double-tap.ts`: two taps further apart than this are two. */
export const DOUBLE_TAP_MS = 350;

/**
 * Tells how far apart the last two taps were made, by the browser's own account.
 *
 * A busy machine may take longer over two clicks than a double tap lasts, and what the
 * second one does then is right. Such a try says nothing about the double tap, so a
 * scenario asks this first and makes the gesture again.
 */
export async function tapsApart(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const taps: number[] = Object.assign(window, { taps: [] }).taps;
    addEventListener('click', (e) => taps.push(e.timeStamp), true);
  });
  return () =>
    page.evaluate(() => {
      const [one, two] = (window as unknown as { taps: number[] }).taps.slice(-2);
      return two! - one!;
    });
}
