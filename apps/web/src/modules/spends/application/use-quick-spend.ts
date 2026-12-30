import { computed, type ComputedRef } from 'vue';
import {
  useMutation,
  useQueryClient,
  useMutationState,
  useQuery,
  onlineManager,
} from '@tanstack/vue-query';
import {
  AccountDtoSchema,
  SpendsPageSchema,
  SpendDtoSchema,
  type AccountDto,
  type CreateSpendInput,
  type SpendDto,
} from '@magermoney/contracts';
import {
  ACCOUNTS_KEY,
  RECORD_BALANCE_KEY,
  JOURNAL_SCOPE,
  type RecordBalanceVars,
} from '@/modules/accounts/offline';
import { parse, listOf, refusalIn, sendAs } from '@/shared/api/client';
import { useApi, useOwnerId } from '@/shared/api/use-api';
import { useDeletion } from '@/shared/api/deletion';
import { versionHeader } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { answeredOrParked } from '@/shared/api/offline-write';
import { pendingId } from '@/shared/api/pending-ids';
import { hasAnswer } from '@/shared/api/unsaved-writes';
import { madeAfter } from '@/shared/api/written';
import { registerSpendMutations } from './register-spend';
import { CREATE_SPEND_KEY, useWaitingSpends, type CreateSpendVars } from './waiting-spends';
import { SPENDS_KEY } from './use-spends';
import { isLive, seenOf } from './spend-on-account';

/** The account list already carries the typed amount. Until its answer comes, the
 * entry it names has a device id; the journal sends it under the two real stamps. */
export function useStatement(selected: ComputedRef<AccountDto | undefined>) {
  const pending = useMutationState({
    filters: {
      mutationKey: RECORD_BALANCE_KEY,
      status: 'pending',
      predicate: (m) => !hasAnswer(m),
    },
    select: (m) => {
      const { id, input, idempotencyKey } = m.state.variables as unknown as RecordBalanceVars;
      return {
        id,
        input,
        key: idempotencyKey,
        at: input.recordedAt ?? new Date(m.state.submittedAt).toISOString(),
      };
    },
  });
  return computed(() => {
    const a = selected.value;
    if (!a) return;
    const balance = pending.value.findLast(
      (b) =>
        b.id === a.id &&
        b.key &&
        (!a.balanceDeclaredAt || b.at.slice(0, 19) >= a.balanceDeclaredAt.slice(0, 19)),
    );
    if (!balance?.key) return a;
    const stamp = { id: pendingId(balance.key), version: '' };
    return {
      ...a,
      current: stamp,
      stated: { ...stamp, amount: balance.input.amount, at: balance.at },
    };
  });
}

export function useLastSpendAccount(active: ComputedRef<AccountDto[]>) {
  const api = useApi();
  const waiting = useWaitingSpends();
  const query = useQuery({
    queryKey: [...ACCOUNTS_KEY, 'last-spend-account'],
    enabled: computed(
      () => active.value.length > 1 && active.value.some((a) => a.hasSpends !== false),
    ),
    queryFn: async () =>
      (await parse(await api.fetch('/spends?limit=1', { method: 'GET' }), SpendsPageSchema))
        .items[0]?.accountId ?? null,
  });
  return computed(() => {
    const marked = active.value.filter((a) => a.isSpending);
    const choices = marked.length ? marked : active.value;
    if (choices.length === 1) return choices[0]!.id;
    const last = waiting.value.at(-1)?.input.accountId ?? query.data.value;
    return choices.find((a) => a.id === last)?.id ?? '';
  });
}

export function useQuickSpend() {
  const qc = useQueryClient();
  const owner = useOwnerId();
  const client = useApi();
  const api = sendAs(client, owner());
  registerSpendMutations(qc, client, owner);
  const m = useMutation<SpendDto, Error, CreateSpendVars>({ mutationKey: CREATE_SPEND_KEY });
  const intent = useIntent<CreateSpendInput>(
    'spend',
    ({ amount, currency, budgetId, accountId, way, note, spentOn }) => ({
      amount,
      currency,
      budgetId,
      accountId,
      way,
      note,
      spentOn,
    }),
  );
  const create = (typed: CreateSpendInput, accountAmount: string | null) =>
    intent.send(typed, (idempotencyKey, input) =>
      answeredOrParked(
        m.mutateAsync({
          ownerId: owner(),
          idempotencyKey,
          input,
          accountAmount,
          ...madeAfter(qc, JOURNAL_SCOPE),
        }),
        m,
      ),
    );
  const confirmations = new Map<string, AccountDto>();
  const undoOf = (saved: SpendDto) => {
    let unchanged = false;
    return {
      undo: async () => {
        if (!onlineManager.isOnline()) throw new TypeError('Offline');
        const list = await parse(
          await api.fetch('/accounts', { method: 'GET' }),
          listOf(AccountDtoSchema),
        );
        const account = list.find((a) => a.id === saved.accountId);
        if (!account) throw new Error('Account unavailable');
        unchanged = saved.way === 'counted' || !isLive(saved, account);
        confirmations.set(saved.id, account);
        try {
          await remove(saved);
        } finally {
          confirmations.delete(saved.id);
        }
      },
      same: () => unchanged,
    };
  };
  // Done through the same versioned deletion as a row in the budget.
  const { remove } = useDeletion(
    async (id, version) => {
      const a = confirmations.get(id)!;
      const res = await api.fetch('/spends/' + id, {
        method: 'DELETE',
        headers: versionHeader(version),
        body: JSON.stringify({ seen: seenOf(a) }),
      });
      if (!res.ok) throw await refusalIn(res, SpendDtoSchema);
    },
    {
      record: 'spends',
      lists: [SPENDS_KEY, ACCOUNTS_KEY],
      drop: (qc, id) => {
        for (const [key, rows] of qc.getQueriesData<SpendDto[]>({ queryKey: SPENDS_KEY }))
          if (Array.isArray(rows))
            qc.setQueryData(
              key,
              rows.filter((s) => s.id !== id),
            );
      },
    },
  );
  return { create, undoOf, fresh: intent.fresh };
}
