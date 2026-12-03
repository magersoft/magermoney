import { computed, type ComputedRef } from 'vue';
import { skipToken, useQuery, useQueryClient } from '@tanstack/vue-query';
import { useAccounts } from '@/modules/accounts';
import { useIncomeSources } from '@/modules/income';
import type { WriteOutcome } from '@/shared/api/offline-write';
import { useOwnerId } from '@/shared/api/use-api';
import {
  dismissUnsaved,
  ownerOf,
  retryUnsaved,
  UNSAVED_KEY,
  type UnsavedWrite,
} from '@/shared/api/unsaved-writes';
import { describeUnsaved, type UnsavedRow } from './describe-unsaved';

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
  dismiss: (id: string) => void;
} {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  const { data } = useQuery<UnsavedWrite[]>({ queryKey: UNSAVED_KEY, queryFn: skipToken });
  return {
    // Signed out, nobody is the owner: every write records one.
    writes: computed(() => (data.value ?? []).filter((w) => ownerOf(w.variables) === ownerId())),
    retry: (id) => retryUnsaved(qc, id),
    dismiss: (id) => dismissUnsaved(qc, id),
  };
}

/**
 * The same writes as the list tells them. Asks for the accounts and the income
 * sources, so it belongs to the list, not to the notice every screen shows. A
 * list that has not arrived, or failed to, is not taken to mean that what a
 * write names was deleted.
 */
export function useUnsavedRows(writes: ComputedRef<UnsavedWrite[]>): ComputedRef<UnsavedRow[]> {
  const accounts = useAccounts();
  const sources = useIncomeSources();
  const known = <T>(list: T[], loading: boolean, failed: boolean) =>
    loading || failed ? undefined : list;
  return computed(() => {
    const lookups = {
      accounts: known(accounts.accounts.value, accounts.isLoading.value, accounts.isError.value),
      sources: known(sources.dtos.value, sources.isLoading.value, sources.isError.value),
    };
    return writes.value.map((write) => describeUnsaved(write, lookups));
  });
}
