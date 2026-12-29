import { computed, type ComputedRef } from 'vue';
import { useAccounts, useNamedAccounts } from '@/modules/accounts';
import { useGoalRecords } from '@/modules/goals';
import { useIncomeSources, useNamedSources } from '@/modules/income';
import type { UnsavedWrite } from '@/shared/api/unsaved-writes';
import type { ScreenState } from '@/shared/query/screen-state';
import { describeUnsaved, namedBy, type UnsavedRow } from './describe-unsaved';

/**
 * The same writes as the list tells them. Asks for the accounts and the income
 * sources, so it belongs to the list, not to the notice every screen shows,
 * and comes with it: the start does not pay for it.
 *
 * The lists may be older than what a write names. Until a fresh answer has come
 * nothing is called deleted: next to such words stands the button that throws the
 * write away. `problems` says why the answer is not coming, for the list to say it
 * once and offer to ask again.
 */
export function useUnsavedRows(writes: ComputedRef<UnsavedWrite[]>): {
  rows: ComputedRef<UnsavedRow[]>;
  problems: ComputedRef<UnsavedProblem[]>;
} {
  const { accounts } = useAccounts();
  const { dtos: goals } = useGoalRecords(() =>
    writes.value.some(
      (w) => w.changed?.fields.some((k) => k === 'goalIds' || k === 'goalId') ?? false,
    ),
  );
  const { dtos: sources } = useIncomeSources();
  const names = computed(() => namedBy(writes.value));
  const ofAccounts = useNamedAccounts(() => names.value.accounts);
  const ofSources = useNamedSources(() => names.value.sources);
  const problem = (
    of: UnsavedProblem['of'],
    ids: string[],
    { problem: state, retry, retrying }: ReturnType<typeof useNamedAccounts>,
  ): UnsavedProblem[] =>
    state.value && ids.length > 0
      ? [{ of, state: state.value, retry, retrying: retrying.value }]
      : [];
  return {
    rows: computed(() => {
      const lookups = {
        goals: goals.value,
        accounts: { list: accounts.value, gone: ofAccounts.gone },
        sources: { list: sources.value, gone: ofSources.gone },
      };
      return writes.value.map((write) => describeUnsaved(write, lookups));
    }),
    problems: computed(() => [
      ...problem('accounts', names.value.accounts, ofAccounts),
      ...problem('sources', names.value.sources, ofSources),
    ]),
  };
}

/** A list the names come from that is not coming, and the way to ask for it again. */
export interface UnsavedProblem {
  of: 'accounts' | 'sources';
  state: ScreenState;
  retry: () => Promise<void>;
  retrying: boolean;
}
