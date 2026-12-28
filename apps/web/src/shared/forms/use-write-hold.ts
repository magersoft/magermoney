import { computed, onScopeDispose, shallowRef, watch } from 'vue';
import { useToast } from '@magermoney/ui';
import { tellsLate, type WriteKind } from '@/shared/api/late-answers';
import { useWriteWait } from '@/shared/api/use-write-wait';

/**
 * One press, one record, on a screen that keeps no `useDraft`. The button is held
 * from the press itself until the screen is gone, and not only while a request is
 * on its way: `isPending` turns a moment after the press, turns back between two
 * requests of one save, and is over before a sheet has closed. A press in any of
 * those moments goes out under a new key and writes a second record.
 *
 *   const hold = useWriteHold('expense', () => props.open);
 *   const letGo = hold.take();
 *   if (!letGo) return;
 *   try {
 *     await create(…);
 *     hold.done();
 *     emit('update:open', false);
 *   } catch (e) {
 *     letGo();
 *     if (hold.leftWith(e)) return;
 *     hold.told(toast(() => t(errorKeyFor(e, …))));
 *   }
 *
 * Only a failure lets go. A sheet that stays mounted names what opens it, and is
 * free again when it is opened for the next record: after `done`, and not when it
 * is only come back to, from another kind, with its write still on the way.
 *
 * What a toast said of one try is not true of the next, and may lie over what
 * has to be read then: the next press takes it away, from whichever sheet it is.
 * A sheet closed and built anew is another one to us and the same to the person.
 *
 * A sheet can be closed before its answer comes, and opened for another record.
 * A long wait is told of by itself (`useWriteWait`), while the sheet is open.
 * It tells each new opening with `opened`, and asks `here` before it closes
 * itself or says something in place: the answer is about the record before. Why it
 * failed is then the app's to say (`leftWith`): there is nothing left to try again.
 */
let said: string | number | undefined;

export function useWriteHold(kind: WriteKind, open?: () => boolean) {
  const { toast } = useToast();
  const wait = useWriteWait(open);
  let answered = () => {};
  const holder = shallowRef<symbol>();
  let finished = false;
  let opening = 0;
  /** The opening the write on its way was made in. */
  let from = 0;
  let tell: (failure: unknown) => void = () => {};
  let gone = false;
  onScopeDispose(() => void (gone = true));
  if (open)
    watch(
      open,
      (now) => {
        if (now && finished) holder.value = undefined;
      },
      { flush: 'sync' },
    );
  return {
    /** For what the sheet writes without holding its button: a delete. */
    wait: wait.begin,
    held: computed(() => holder.value !== undefined),
    /** Nothing when a write has it already; else what lets go, and only of this one. */
    take(): (() => void) | undefined {
      if (holder.value) return undefined;
      const mine = Symbol('write');
      holder.value = mine;
      finished = false;
      from = opening;
      tell = tellsLate(kind);
      if (said !== undefined) toast.dismiss(said);
      said = undefined;
      const ended = (answered = wait.begin());
      return () => {
        ended();
        if (holder.value === mine) holder.value = undefined;
      };
    },
    /** It is written, and the sheet is on its way out, or open for another record by now. */
    done(): void {
      answered();
      if (from === opening) finished = true;
      else holder.value = undefined;
    },
    /** The sheet starts anew, for another record. */
    opened(): void {
      opening += 1;
    },
    /** Asked at the press, and again at the answer: is the sheet still the one that was pressed? */
    here(): () => boolean {
      const at = opening;
      return () => at === opening;
    },
    /** Closed since the press, or open for another record: the app tells of the failure, and not the sheet. */
    leftWith(failure: unknown): boolean {
      if (!open || (!gone && open() && from === opening)) return false;
      tell(failure);
      return true;
    },
    /** The toast that says why this try failed. */
    told(id: string | number): void {
      said = id;
    },
  };
}
