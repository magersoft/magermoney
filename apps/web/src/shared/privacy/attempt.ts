import { readonly, ref } from 'vue';
import type { Privacy } from '.';

/** After this long the device is not merely busy, and the person is told so. */
const SLOW = 5000;

/**
 * One check at a time, which the person can call off. A stalled IndexedDB may
 * never answer, and `privacy.cancel` withdraws the grant without ending the
 * promise, so the screen stops waiting by itself.
 */
export function createAttempt(privacy: Pick<Privacy, 'cancel'>) {
  const busy = ref(false);
  const slow = ref(false);
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function settle() {
    clearTimeout(timer);
    busy.value = slow.value = false;
  }

  /**
   * Starts `check` at once: WebAuthn asks for the press itself. `undefined` when
   * it was called off or another one has begun: its answer is no longer about
   * this screen, and there is nothing to show. A check of more than one step asks
   * `current` before the next: called off, it must not go on to open the screen.
   */
  async function run<T>(check: (current: () => boolean) => Promise<T>): Promise<T | undefined> {
    const mine = ++latest;
    settle();
    busy.value = true;
    timer = setTimeout(() => (slow.value = true), SLOW);
    try {
      const answer = await check(() => mine === latest);
      return mine === latest ? answer : undefined;
    } catch (error) {
      if (mine === latest) throw error;
      return undefined;
    } finally {
      if (mine === latest) settle();
    }
  }

  function stop() {
    latest++;
    settle();
    privacy.cancel();
  }

  return { busy: readonly(busy), slow: readonly(slow), run, stop };
}
