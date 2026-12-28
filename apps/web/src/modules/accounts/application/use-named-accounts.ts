import { computed, ref, shallowRef, watch, type ComputedRef } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import type { AccountDto } from '@magermoney/contracts';
import { isNetworkFailure } from '@/shared/api/client';
import { isLate } from '@/shared/api/connection';
import { forAWhile, type ScreenState } from '@/shared/query/screen-state';
import { ACCOUNTS_KEY, useAccountsQuery } from './use-accounts';

/**
 * The accounts a form names by id, against the list that says what they are.
 *
 * The list is saved on the device, so it can be here and still not know an
 * account made on another device since. One the list lacks is therefore not
 * «no account»: it is `unknown` until a fresh answer comes, which is asked for
 * at once, and only an answer without it makes it `gone`.
 *
 * `kept` says that the accounts belong to a record already written. The server
 * does not let such an account be deleted, so it is never gone, only unknown.
 */
export function useNamedAccounts(named: () => readonly string[], kept: () => boolean) {
  const client = useQueryClient();
  const query = useAccountsQuery();
  const notIn = (list: readonly AccountDto[] | undefined) =>
    named().filter((id) => id !== '' && !list?.some((a) => a.id === id));
  const missing = computed(() => notIn(query.data.value));
  /** What the last fresh answer did not have. */
  const absent = shallowRef<readonly string[]>([]);
  const gone = (id: string) => !kept() && missing.value.includes(id) && absent.value.includes(id);
  const unknown: ComputedRef<boolean> = computed(() => missing.value.some((id) => !gone(id)));

  async function ask() {
    const answer = await query.refetch({ cancelRefetch: false });
    if (answer.isSuccess) absent.value = notIn(answer.data);
  }
  watch(
    () => missing.value.join(),
    () => {
      if (unknown.value) void ask();
    },
    { immediate: true },
  );

  const late = () => {
    const asked = client.getQueryCache().find({ queryKey: ACCOUNTS_KEY, exact: true });
    return asked !== undefined && isLate(client, asked);
  };
  /** Why nothing can be said of the accounts: nobody is asking any more, or the server is silent. */
  const stopped = computed<ScreenState | undefined>(() => {
    if (query.data.value !== undefined && !unknown.value) return undefined;
    if (query.fetchStatus.value === 'fetching') return late() ? 'offline' : undefined;
    if (query.fetchStatus.value === 'paused' || isNetworkFailure(query.error.value))
      return 'offline';
    return query.isError.value ? 'failed' : 'missing';
  });
  /** The same, held while it is asked again: the button must not leave from under the finger. */
  const before = shallowRef<ScreenState>();
  const retrying = ref(false);
  async function retry() {
    if (retrying.value) return;
    before.value = stopped.value;
    retrying.value = true;
    try {
      await forAWhile(ask());
    } finally {
      retrying.value = false;
    }
  }
  const problem = computed(() => (retrying.value ? before.value : stopped.value));

  return { unknown, gone, problem, retry, retrying };
}
