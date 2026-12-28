import { computed, ref, watch, type ComputedRef } from 'vue';
import {
  addDays,
  expectedPayout,
  firstOfMonth,
  lastOfMonth,
  type IsoDate,
  type Payout,
} from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';
import { useIncomeSources } from './use-income-sources';
import { useInflows } from './use-inflows';
import { todayIso } from '@/shared/dates/today';

/**
 * The inflows it takes to tell which payout one of that day is: from the month
 * before to the month after, as far as there is one. For today it is the window
 * Home reads, so the list is there already, and without a connection as well.
 */
export function payoutWindow(on: IsoDate, today: IsoDate): { from: IsoDate; to: IsoDate } {
  const next = addDays(lastOfMonth(on), 1);
  return {
    from: firstOfMonth(addDays(firstOfMonth(on), -1)),
    to: lastOfMonth(next < today ? next : today),
  };
}

/**
 * The payout an inflow of this source and day would be, to offer as its amount
 * (`expectedPayout` has the rules). A saved list may be missing the very receipt
 * that was this payout, so nothing is offered before the lists have been asked
 * for again; without a connection the saved ones are all there is. Once offered
 * it stays through a later reading: a button must not go from under the finger.
 */
export function useExpectedPayout(
  asked: () => { sourceId: string; on: IsoDate } | undefined,
): ComputedRef<Payout | null> {
  const span = computed(() => {
    const on = asked()?.on;
    return on ? payoutWindow(on, todayIso()) : undefined;
  });
  const inflows = useInflows(() => span.value ?? {}, { enabled: () => span.value !== undefined });
  const sources = useIncomeSources();
  const read = ref(false);
  watch(
    [
      () => span.value && `${span.value.from} ${span.value.to}`,
      () => inflows.isLoaded.value && sources.isLoaded.value,
      () => inflows.isFetching.value || sources.isFetching.value,
    ],
    ([window, loaded, fetching], [before]) => {
      if (window !== before) read.value = false;
      if (window && loaded && !fetching) read.value = true;
    },
    { immediate: true },
  );
  return computed(() => {
    const wanted = asked();
    if (amountsHidden() || !read.value || !wanted) return null;
    const source = sources.sources.value.find((s) => s.id === wanted.sourceId);
    return source
      ? expectedPayout({
          source,
          inflows: inflows.inflows.value,
          since: payoutWindow(wanted.on, todayIso()).from,
          on: wanted.on,
        })
      : null;
  });
}
