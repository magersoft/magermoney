import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { AccountDtoSchema, type AccountDto } from '@magermoney/contracts';
import { useOwnerId } from '@/shared/api/use-api';
import { dismissUnsaved, ownerOf, unsavedWrites } from '@/shared/api/unsaved-writes';

/** What an edit may hold, read field by field: a write refused over one of them still opens with the rest. */
const EditSchema = AccountDtoSchema.partial();

/**
 * An edit of an account that was made with no connection and then refused, for
 * the form it is put right in. The address names it by its id, never by what
 * is in it. Anything that is not this person's edit of this account is nothing.
 */
export function useRefusedEdit(
  writeId: MaybeRefOrGetter<unknown>,
  accountId: MaybeRefOrGetter<string | null>,
) {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  const write = computed(() =>
    unsavedWrites(qc).find(
      ({ id, variables }) =>
        id === toValue(writeId) &&
        ownerOf(variables) === ownerId() &&
        (variables as { id?: unknown }).id === toValue(accountId),
    ),
  );
  return {
    edit: computed<Partial<AccountDto> | undefined>(() => {
      const input = (write.value?.variables as { input?: unknown } | undefined)?.input;
      return EditSchema.safeParse(input).data as Partial<AccountDto> | undefined;
    }),
    /** Once the form's own write is sent or parked, the refused one is let go. */
    letGo: () => write.value && dismissUnsaved(qc, write.value.id),
  };
}
