import { onScopeDispose, ref } from 'vue';
import { err, ok, type Result } from 'neverthrow';
import { usePrivacy } from '@/shared/privacy';
import { createAttempt } from '@/shared/privacy/attempt';
import type { PinPause } from '@/shared/privacy/use-pin-pause';
import type { PinResult } from './device-lock';
import type { PasskeyResult } from './passkeys';

/** Keys of `lockSettings.problem`. */
export const LOCK_PROBLEMS = [
  'noCrypto',
  'storage',
  'stale',
  'unfinished',
  'keyGone',
  'keyRejected',
] as const;
export type LockProblem = (typeof LOCK_PROBLEMS)[number];

const PROBLEMS: Record<string, LockProblem> = {
  'crypto-unavailable': 'noCrypto',
  unavailable: 'storage',
  cancelled: 'unfinished',
  'provider-unavailable': 'unfinished',
  unsupported: 'unfinished',
  missing: 'keyGone',
  rejected: 'keyRejected',
};

/**
 * One change of the lock at a time, and what came of it. The answer stays in the
 * form: a change closes the screen, and a toast would be gone with it.
 */
export function useLockForm(pause?: PinPause) {
  const privacy = usePrivacy();
  const { busy, slow, run, stop } = createAttempt(privacy);
  const wrong = ref(false);
  const problem = ref<LockProblem | null>(null);

  function forget() {
    wrong.value = false;
    problem.value = null;
  }

  /**
   * `refused` is already on the screen. `undefined` when the person called it off
   * or began again: the answer came too late, and the form must not move for it.
   */
  async function submit<T>(
    check: () => Promise<PinResult<T> | PasskeyResult<T>>,
  ): Promise<Result<T, 'refused'> | undefined> {
    forget();
    const answer = await run<PinResult<T> | PasskeyResult<T>>(check);
    if (!answer) return;
    if (answer.isOk()) return ok(answer.value);
    // A lock that cannot be read comes first, and the screen says that itself.
    if (!privacy.failed.value) {
      const { error } = answer;
      if (typeof error === 'object') pause?.begin(error.retryAfterMs);
      else if (error === 'wrong') wrong.value = true;
      else problem.value = PROBLEMS[error] ?? 'stale';
    }
    return err('refused');
  }

  // Nobody is left to hear the answer, so nothing may change after this.
  onScopeDispose(() => void (busy.value && stop()));
  return { busy, slow, wrong, problem, submit, stop, forget };
}
