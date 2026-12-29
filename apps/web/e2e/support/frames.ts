import { expect, type Page } from '@playwright/test';

type Watched = Window & { __frames: { draws: number; owed: Set<number> } };

/** Counts what the page asks of WebGL, and the frames it has asked for and not got, from before its first script. */
export const watchFrames = (page: Page) =>
  page.addInitScript(() => {
    const seen = ((window as unknown as Watched).__frames = { draws: 0, owed: new Set<number>() });
    const [ask, cancel] = [requestAnimationFrame, cancelAnimationFrame];
    window.requestAnimationFrame = (then) => {
      const id = ask.call(window, (now) => {
        seen.owed.delete(id);
        then(now);
      });
      seen.owed.add(id);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      seen.owed.delete(id);
      cancel.call(window, id);
    };
    if (!('WebGL2RenderingContext' in window)) return;
    const gl = WebGL2RenderingContext.prototype as unknown as Record<string, () => unknown>;
    // Not `drawBuffers`, which draws nothing, nor the getters of the buffer's size.
    const drawing = /^draw(Arrays|Elements|RangeElements)/;
    for (const name of Object.getOwnPropertyNames(gl).filter((key) => drawing.test(key))) {
      const draw = gl[name] as (...a: unknown[]) => unknown;
      gl[name] = function (this: unknown, ...args: unknown[]) {
        seen.draws += 1;
        return draw.apply(this, args);
      };
    }
  });

export const drawsOf = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as Watched).__frames.draws);

/**
 * Waits until the scene sleeps, and gives the count of what it has drawn. It
 * sleeps when it owes no frame: on a busy machine the next one may be a second
 * away, and a count that stands still says nothing. The second look is for what
 * is still on its way from the network.
 */
export async function asleep(page: Page): Promise<number> {
  let last = -1;
  await expect
    .poll(
      async () => {
        const { draws, owed } = await page.evaluate(() => {
          const seen = (window as unknown as Watched).__frames;
          return { draws: seen.draws, owed: seen.owed.size };
        });
        const still = owed === 0 && draws === last;
        last = draws;
        return still;
      },
      { intervals: [1000], timeout: 20_000 },
    )
    .toBe(true);
  return last;
}
