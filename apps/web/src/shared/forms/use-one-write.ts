import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';
import { tellsLate, type WriteKind } from '@/shared/api/late-answers';
import { useWriteWait } from '@/shared/api/use-write-wait';

/**
 * The screen of one record writes one thing at a time (TASK-204). Whatever on it writes
 * past `useDraft` goes through one of these: ending, deleting, pinning, a mark taken back.
 *
 *   const writes = useOneWrite<'end' | 'delete'>();
 *   const end = () => writes.run('end', () => update(…), { kind: 'budget', failed });
 *
 *   <Button :pending="writes.is('end')" :disabled="writes.busy.value" … />
 *
 * The one that was pressed waits, and says what it does; the rest of what changes or
 * leaves the record is `disabled` meanwhile, to be seen as such. Two of them on the way
 * at once would each go out over what the other has not told yet, and two that share one
 * `isPending` would both say that they are at work.
 *
 * It holds from the press until `done` or `failed` is through, a way to the next screen
 * included, and tells of a long wait (`useWriteWait`).
 */
export interface OneWrite<W extends string = string> {
  /** Something here is on its way. */
  busy: ComputedRef<boolean>;
  /** And this is what. */
  is: (what: W) => boolean;
  /** Does nothing while there is another one. */
  run: (what: W, write: () => Promise<unknown>, then?: Then) => Promise<void>;
}

interface Then {
  /** Whose outcome the app tells to somebody who has left the screen. Without it the write tells it itself. */
  kind?: WriteKind;
  done?: () => unknown;
  /** Without it the failure is the caller's to catch. */
  failed?: (error: unknown) => unknown;
}

export function useOneWrite<W extends string = string>(): OneWrite<W> {
  const doing = shallowRef<W>();
  const wait = useWriteWait();
  let gone = false;
  onScopeDispose(() => (gone = true));

  async function run(what: W, write: () => Promise<unknown>, { kind, done, failed }: Then = {}) {
    if (doing.value !== undefined) return;
    doing.value = what;
    const answered = wait.begin();
    const tell = kind && tellsLate(kind);
    try {
      try {
        await write().finally(answered);
      } catch (error) {
        if (gone && tell) return tell(error);
        if (!failed) throw error;
        await failed(error);
        return;
      }
      if (gone && tell) return tell();
      await done?.();
    } finally {
      doing.value = undefined;
    }
  }

  return {
    busy: computed(() => doing.value !== undefined),
    is: (what) => doing.value === what,
    run,
  };
}
