import { onScopeDispose, ref, type Ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useOwnerId } from '@/shared/api/use-api';
import { EMPTY_FILTER, type AccountFilter } from '../domain/account-filter';

interface ListView {
  filter: AccountFilter;
  archive: boolean;
}

/** How the list was left on the way to an account's form, and whose it is. */
let left: { owner: string | null; view: ListView } | null = null;

/**
 * How the list is being looked at: its filter, and whether the archive is open.
 * The list and an account are one screen, so both hold while accounts are
 * opened and closed and while the window changes its width. The form of an
 * account is a screen of its own, and coming back from it is still coming back;
 * from anywhere else the list opens whole. A link to the archive
 * (`/accounts?archive=open`) opens it whatever was left behind.
 */
export function useListView(): {
  filter: Ref<AccountFilter>;
  archive: Ref<boolean>;
  /** The screen was opened by a link to the archive. */
  toArchive: boolean;
} {
  const owner = useOwnerId();
  const router = useRouter();
  const back = left?.owner === owner() ? left?.view : undefined;
  left = null;
  const toArchive = useRoute().query.archive === 'open';
  const filter = ref<AccountFilter>(back?.filter ?? EMPTY_FILTER);
  const archive = ref(toArchive || (back?.archive ?? false));

  onScopeDispose(() => {
    /* The new screen's address already: a screen is taken down after the move. */
    if (/^\/accounts\/./.test(router.currentRoute.value.path))
      left = { owner: owner(), view: { filter: filter.value, archive: archive.value } };
  });
  return { filter, archive, toArchive };
}
