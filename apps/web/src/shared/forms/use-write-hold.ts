import { computed, shallowRef, watch } from 'vue';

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
 *   try { await create(…); emit('update:open', false); } catch { letGo(); … }
 *
 * Only a failure lets go. A sheet that stays mounted names what opens it, and is
 * free again when it is opened for the next record.
 */
export function useWriteHold(open?: () => boolean) {
  const holder = shallowRef<symbol>();
  if (open)
    watch(
      open,
      (now) => {
        if (now) holder.value = undefined;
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
      return () => {
        if (holder.value === mine) holder.value = undefined;
      };
    },
  };
}
