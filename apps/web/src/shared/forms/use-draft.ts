import { computed, reactive, ref, watch, type ComputedRef } from 'vue';
import { useRouter, type RouteLocationRaw } from 'vue-router';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * What a form is holding, and what it opened with. The difference between the
 * two is what the person wrote, and it is theirs: nothing that arrives later —
 * a refetch, the rollback of a refused save, a slow list — writes over it.
 *
 *   const draft = useDraft({ name: '', currency: '' });
 *   const { form } = draft;
 *   draft.fillFrom(record, (r) => ({ name: r.name, currency: r.currency }));
 *
 * `EntityForm` takes the draft and asks before it is left behind; a save that
 * went through leaves by `leave`, which does not ask.
 */
export function useDraft<T extends object>(blank: T) {
  const router = useRouter();
  const form = reactive(copy(blank)) as T;
  const opened = reactive(copy(blank)) as T;
  const saved = ref(false);

  /** What the app writes into the form: a record, a default. Not the person's, so nothing to lose. */
  function put(values: Partial<T>): void {
    Object.assign(form, copy(values));
    Object.assign(opened, copy(values));
  }

  /**
   * Fills the form from the record it is open on, once for each record. The
   * record goes on changing under it: an optimistic save writes to it and a
   * refusal takes that back, and then the form must still hold what the person
   * wrote, because that is what they will send again.
   */
  function fillFrom<R extends { id: string }>(
    record: () => R | undefined,
    values: (record: R) => Partial<T>,
  ): void {
    let filled: string | undefined;
    watch(
      record,
      (found) => {
        if (!found || found.id === filled) return;
        filled = found.id;
        put(values(found));
      },
      { immediate: true },
    );
  }

  /** Something here is the person's and has not been saved. */
  const unsaved: ComputedRef<boolean> = computed(
    () => !saved.value && JSON.stringify(form) !== JSON.stringify(opened),
  );

  /** Whether this field is not as it was opened. */
  const changed = (field: keyof T): boolean =>
    JSON.stringify(form[field]) !== JSON.stringify(opened[field]);

  /** Where a save that went through takes the person. */
  async function leave(to: RouteLocationRaw): Promise<void> {
    saved.value = true;
    await router.replace(to);
  }

  return { form, put, fillFrom, unsaved, changed, leave };
}
