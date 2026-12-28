import type { BrowserContext } from '@playwright/test';

/** Install before navigation. Keep both the wait and its cancellation on the
 * browser clock, even when a test later moves the app's timers forward.
 * `always` is for a scenario that is about slow frames in an ordinary run too. */
export async function slowFrames(context: BrowserContext, always = false) {
  if (!always && process.env.E2E_SLOW_FRAMES !== '1') return;
  await context.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    const wait = window.setTimeout.bind(window);
    const clear = window.clearTimeout.bind(window);
    const pending = new Map<number, () => void>();
    let next = 0;
    window.requestAnimationFrame = (draw) => {
      const id = ++next;
      const timer = wait(() => {
        const requested = frame((time) => {
          pending.delete(id);
          draw(time);
        });
        pending.set(id, () => cancel(requested));
      }, 150);
      pending.set(id, () => clear(timer));
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      pending.get(id)?.();
      pending.delete(id);
    };
  });
}
