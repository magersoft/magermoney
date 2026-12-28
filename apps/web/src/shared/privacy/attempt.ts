import { readonly, ref } from 'vue';
import { IDLE, type Privacy } from '.';

/** After this long the device is not merely busy, and the person is told so. */
const SLOW = 5000;

/**
 * Waits for a part of the check, for as long as the lock stays the one it was
 * asked about. `undefined` once the app has left the screen, the lock has shut
 * again, another person has come or the idle limit has passed: the check ends
 * there, at once, and what arrives later must not go on to open the screen.
 */
export type Hold = <T>(part: Promise<T>) => Promise<T | undefined>;

/**
 * One check at a time, which the person can call off. A stalled IndexedDB may
 * never answer, and `privacy.cancel` withdraws the grant without ending the
 * promise, so the screen stops waiting by itself.
 */
export function createAttempt(privacy: Pick<Privacy, 'cancel' | 'credentialTarget'>) {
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
   * this screen, and there is nothing to show. A check that has to wait before it
   * reaches `privacy` waits through `hold`: until then nobody else ends it.
   */
  async function run<T>(check: (hold: Hold) => Promise<T>): Promise<T | undefined> {
    const mine = ++latest;
    const hold: Hold = async (part) => {
      const asked = privacy.credentialTarget();
      if (!asked) return;
      let idle: ReturnType<typeof setTimeout> | undefined;
      const ended = new Promise<undefined>((resolve) => {
        asked.signal.addEventListener('abort', () => resolve(undefined), { once: true });
        idle = setTimeout(resolve, IDLE, undefined);
      });
      const got = await Promise.race([part, ended]);
      clearTimeout(idle);
      return mine === latest && asked.fresh() ? got : undefined;
    };
    clearTimeout(timer);
    slow.value = false;
    // One that takes over from another leaves no gap: the end of a check erases its digits.
    busy.value = true;
    timer = setTimeout(() => (slow.value = true), SLOW);
    try {
      const answer = await check(hold);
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
