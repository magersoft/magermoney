import { computed, type ComputedRef } from 'vue';
import { skipToken, useQuery, useQueryClient } from '@tanstack/vue-query';
import { useAccounts, useNamedAccounts } from '@/modules/accounts';
import { useIncomeSources, useNamedSources } from '@/modules/income';
import type { WriteOutcome } from '@/shared/api/offline-write';
import { useOwnerId } from '@/shared/api/use-api';
import {
  dismissUnsaved,
  keepPresent,
  ownerOf,
  retryUnsaved,
  UNSAVED_KEY,
  type UnsavedWrite,
} from '@/shared/api/unsaved-writes';
import type { ScreenState } from '@/shared/query/screen-state';
import { describeUnsaved, namedBy, type UnsavedRow } from './describe-unsaved';

/**
 * The signed-in person's writes that never got saved, as the watch keeps them.
 * Read from the cache and never fetched: there is nothing to fetch them from,
 * and a fetch racing the watch could put back a list from before the last
 * refusal.
 *
 * The list itself comes back from IndexedDB without passing the watch, so it is
 * read by owner too: a sign-out that never ran (a session that lapsed with the
 * tab closed) must not show the next person someone else's amounts, nor let
 * them send those again as their own.
 */
export function useUnsavedWrites(): {
  writes: ComputedRef<UnsavedWrite[]>;
  retry: (id: string) => Promise<WriteOutcome>;
  /** Of an edit whose record was changed elsewhere: that one stays, and the rest of theirs goes out. */
  keepNow: (id: string) => Promise<WriteOutcome>;
  dismiss: (id: string) => void;
} {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  const { data } = useQuery<UnsavedWrite[]>({ queryKey: UNSAVED_KEY, queryFn: skipToken });
  return {
    // Signed out, nobody is the owner: every write records one.
    writes: computed(() => (data.value ?? []).filter((w) => ownerOf(w.variables) === ownerId())),
    retry: (id) => retryUnsaved(qc, id),
    keepNow: (id) => keepPresent(qc, id),
    dismiss: (id) => dismissUnsaved(qc, id),
  };
}

/**
 * The same writes as the list tells them. Asks for the accounts and the income
 * sources, so it belongs to the list, not to the notice every screen shows.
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
