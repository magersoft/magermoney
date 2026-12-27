import { computed, shallowRef, watch } from 'vue';
import { useToast } from '@magermoney/ui';

/**
 * One press, one record, on a screen that keeps no `useDraft`. The button is held
 * from the press itself until the screen is gone, and not only while a request is
 * on its way: `isPending` turns a moment after the press, turns back between two
 * requests of one save, and is over before a sheet has closed. A press in any of
 * those moments goes out under a new key and writes a second record.
 *
 *   const hold = useWriteHold(() => props.open);
 *   const letGo = hold.take();
 *   if (!letGo) return;
 *   try {
 *     await create(…);
 *     hold.done();
 *     emit('update:open', false);
 *   } catch (e) {
 *     letGo();
 *     hold.told(toast(() => t(errorKeyFor(e, …))));
 *   }
 *
 * Only a failure lets go. A sheet that stays mounted names what opens it, and is
 * free again when it is opened for the next record: after `done`, and not when it
 * is only come back to, from another kind, with its write still on the way.
 *
 * What a toast said of one try is not true of the next, and may lie over what
 * has to be read then: the next press takes it away.
 */
export function useWriteHold(open?: () => boolean) {
  const { toast } = useToast();
  const holder = shallowRef<symbol>();
  let finished = false;
  let said: string | number | undefined;
  if (open)
    watch(
      open,
      (now) => {
        if (now && finished) holder.value = undefined;
      },
      { flush: 'sync' },
    );
  return {
    held: computed(() => holder.value !== undefined),
    /** Nothing when a write has it already; else what lets go, and only of this one. */
    take(): (() => void) | undefined {
      if (holder.value) return undefined;
      const mine = Symbol('write');
      holder.value = mine;
      finished = false;
      if (said !== undefined) toast.dismiss(said);
      said = undefined;
      return () => {
        if (holder.value === mine) holder.value = undefined;
      };
    },
    /** It is written, and the sheet is on its way out. */
    done(): void {
      finished = true;
    },
    /** The toast that says why this try failed. */
    told(id: string | number): void {
      said = id;
    },
  };
}
