import type { Locator } from '@playwright/test';

/** Nothing lies over it: a press in any part of it would be a press on it. */
export const uncovered = (target: Locator) =>
  target.evaluate((e) => {
    const { left, right, top, bottom } = e.getBoundingClientRect();
    const xs = [left + 2, (left + right) / 2, right - 2];
    const ys = [top + 2, (top + bottom) / 2, bottom - 2];
    return xs.every((x) =>
      ys.every((y) => {
        const hit = document.elementFromPoint(x, y);
        return hit !== null && (e.contains(hit) || hit.contains(e));
      }),
    );
  });
