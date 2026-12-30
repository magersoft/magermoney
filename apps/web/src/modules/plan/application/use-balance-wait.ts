import { ref, watchEffect } from 'vue';
import { useMutationState, type MutationKey } from '@tanstack/vue-query';
import { CREATE_INFLOW_KEY, type CreateInflowVars } from '@/modules/income/offline';
import { CREATE_TRANSFER_KEY, type CreateTransferVars } from '@/modules/transfers/offline';
import { CREATE_SPEND_KEY, type CreateSpendVars } from '@/modules/spends/offline';

const BALANCE_WAIT_MS = 10_000;

function useLastWrite<T extends { input: unknown }>(
  mutationKey: MutationKey,
  affects: (input: T['input'], id: string) => boolean,
) {
  const pending = useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: ({ state }) => ({
      at: state.submittedAt,
      input: (state.variables as unknown as T).input,
    }),
  });
  return (id: string) => pending.value.findLast((w) => affects(w.input, id))?.at ?? 0;
}

// A fresh receipt updates the amount before the account read supplies its new
// stamp. Manual statements already have a pending id that the queue resolves.
export function useBalanceWait(selected: () => string | undefined) {
  const debit = useLastWrite<CreateSpendVars>(
    CREATE_SPEND_KEY,
    (s, id) => s.way === 'debit' && s.accountId === id,
  );
  const inflow = useLastWrite<CreateInflowVars>(CREATE_INFLOW_KEY, (i, id) => i.accountId === id);
  const transfer = useLastWrite<CreateTransferVars>(
    CREATE_TRANSFER_KEY,
    (t, id) => t.fromAccountId === id || t.toAccountId === id,
  );
  const reason = ref<'purchase.updatingBalance' | 'purchase.updatingAccount'>();
  watchEffect((cleanup) => {
    reason.value = undefined;
    const id = selected();
    if (!id) return;
    const spent = debit(id);
    const at = Math.max(spent, inflow(id), transfer(id));
    // Switching accounts never restarts the wait. After it the server checks seen.
    if (!at) return;
    const left = BALANCE_WAIT_MS - Math.max(0, Date.now() - at);
    if (left <= 0) return;
    reason.value = at === spent ? 'purchase.updatingBalance' : 'purchase.updatingAccount';
    const timer = setTimeout(() => (reason.value = undefined), left);
    cleanup(() => clearTimeout(timer));
  });
  return reason;
}
