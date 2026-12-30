import { computed, onScopeDispose, shallowReactive, type ComputedRef } from 'vue';

const held = shallowReactive(new Set<ComputedRef<boolean>>());

/**
 * For a screen that keeps the numbers of before while what they are made of has changed
 * and one part of it is still on its way: beside them stands what is new already, and
 * no query says so, for the one that is asked has nothing yet.
 */
export function useOldNumbers(old: () => boolean): void {
  const mine = computed(old);
  held.add(mine);
  onScopeDispose(() => held.delete(mine));
}

/** Read by the shell, which says so (`ConnectionMark`). */
export const showsOldNumbers = (): boolean => [...held].some((old) => old.value);
