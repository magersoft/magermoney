import { computed, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import { useQueryClient, type QueryKey } from '@tanstack/vue-query';
import { isNetworkFailure } from '@/shared/api/client';
import { isLate } from '@/shared/api/connection';
import { forAWhile, type ScreenState } from './screen-state';

/** What is asked of the list's query: a part of what `useQuery` returns. */
interface ListQuery<T> {
  data: Ref<readonly T[] | undefined>;
  error: Ref<unknown>;
  isError: Ref<boolean>;
  fetchStatus: Ref<'fetching' | 'paused' | 'idle'>;
  refetch: (options: {
    cancelRefetch: boolean;
  }) => Promise<{ isSuccess: boolean; data: readonly T[] | undefined }>;
}

/**
 * The records something names by id, against the list that says what they are.
 *
 * The list is saved on the device, so it can be here and still not know a record
 * made on another device since. One the list lacks is therefore not «no such
 * record»: it is `unknown` until a fresh answer comes, which is asked for at
 * once, and only an answer without it makes it `gone`.
 *
 * `kept` says that the server does not let such a record be deleted while what
 * names it is there: it is never gone then, only unknown.
 */
export function useNamedRecords<T extends { id: string }>(
  { key, query }: { key: QueryKey; query: ListQuery<T> },
  named: () => readonly string[],
  kept: () => boolean = () => false,
) {
  const client = useQueryClient();
  const notIn = (list: readonly T[] | undefined) =>
    named().filter((id) => id !== '' && !list?.some((x) => x.id === id));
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
    const asked = client.getQueryCache().find({ queryKey: key, exact: true });
    return asked !== undefined && isLate(client, asked);
  };
  /** Why nothing can be said of them: nobody is asking any more, or the server is silent. */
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
