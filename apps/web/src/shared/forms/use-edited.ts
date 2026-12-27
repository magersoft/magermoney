import { computed } from 'vue';
import { useRoute } from 'vue-router';
import type { QueryKey } from '@tanstack/vue-query';
import { useReadRegion, type ScreenState } from '@/shared/query/screen-state';

/**
 * Which record an entity's form is open on. `/…/new` has no id in its address
 * and is ready at once; `/…/:id/edit` is ready when the record is in the list,
 * and `missing` once the list has answered without it — a stale link, or the
 * record was just deleted.
 *
 * What it returns besides `id` and `record` goes straight to `EntityForm`.
 */
export function useEdited<T>(key: QueryKey, find: (id: string) => T | undefined) {
  const route = useRoute();
  const region = useReadRegion({ keys: () => [key] });
  const id = computed(() => (route.params.id ? String(route.params.id) : null));
  const record = computed(() => (id.value === null ? undefined : find(id.value)));
  const state = computed<ScreenState>(() => {
    if (id.value === null || record.value !== undefined) return 'ready';
    return region.state.value === 'ready' ? 'missing' : region.state.value;
  });
  return { id, record, state, retry: region.retry, retrying: region.retrying };
}
