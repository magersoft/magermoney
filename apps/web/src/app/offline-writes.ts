import type { QueryClient } from '@tanstack/vue-query';
import { registerAccountMutations } from '@/modules/accounts/offline';
import { registerIncomeMutations } from '@/modules/income/offline';
import { registerProfileMutations } from '@/modules/profile/offline';
import { registerSpendMutations } from '@/modules/spends/offline';
import { registerTransferMutations } from '@/modules/transfers/offline';
import type { ApiClient } from '@/shared/api/client';
import { watchUnsavedWrites } from '@/shared/api/unsaved-writes';

/**
 * A write that paused offline is restored from IndexedDB without any screen
 * behind it, so the client has to know what those mutations do before it is
 * asked to replay them. The modules say it; only the root, which owns the API
 * client, can wire it.
 *
 * Every key registered here can be parked, and a write parked under it may be
 * sent by a later release: `test/fixtures/parked-writes.json` holds a sample of
 * each, and a key, its queue or its variables change only if those samples are
 * still sent as they were meant.
 *
 * Nobody waits for such a write when it finally goes out — its sheet closed
 * long ago — so one the server refuses is kept for the person to send again,
 * put right or let go (`unsaved-writes.ts`). Watched from here, before the
 * restore, so the writes an earlier start parked are seen too.
 */
export function registerOfflineWrites(
  queryClient: QueryClient,
  api: ApiClient,
  ownerId: () => string | null,
): void {
  registerAccountMutations(queryClient, api, ownerId);
  registerSpendMutations(queryClient, api, ownerId);
  registerTransferMutations(queryClient, api, ownerId);
  registerIncomeMutations(queryClient, api, ownerId);
  registerProfileMutations(queryClient, api, ownerId);
  watchUnsavedWrites(queryClient, ownerId);
}
