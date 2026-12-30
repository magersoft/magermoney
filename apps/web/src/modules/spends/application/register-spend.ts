import type { QueryClient } from '@tanstack/vue-query';
import type { AccountDto, SpendDto } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
import { ACCOUNTS_KEY, JOURNAL_SCOPE, shiftBalances } from '@/modules/accounts/offline';
import { ApiError, type ApiClient } from '@/shared/api/client';
import { PARKED_OFFLINE, assertOwner } from '@/shared/api/offline-write';
import { invalidateWhenDrained } from '@/shared/api/write-queue';
import { CREATE_SPEND_KEY, type CreateSpendVars } from './waiting-spends';

interface Patch {
  before: string;
  after: string;
}
export function registerSpendMutations(
  qc: QueryClient,
  api: ApiClient,
  owner: () => string | null,
) {
  qc.setMutationDefaults(CREATE_SPEND_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    onMutate: async ({
      input,
      ownerId,
      accountAmount,
    }: CreateSpendVars): Promise<Patch | undefined> => {
      assertOwner(ownerId, owner());
      await qc.cancelQueries({ queryKey: ACCOUNTS_KEY });
      const accounts = qc.getQueryData<AccountDto[]>(ACCOUNTS_KEY);
      const a = accounts?.find((a) => a.id === input.accountId);
      if (!a || a.balance === null || input.way !== 'debit') return;
      const due = accountAmount ?? (input.currency === a.currency ? input.amount : null);
      // Without a local price there is no optimistic change, but the reply
      // still has to debit this balance if the next read fails.
      if (!due) return { before: a.balance, after: a.balance };
      const next = shiftBalances(accounts, [{ accountId: a.id, by: new Decimal(due).negated() }]);
      qc.setQueryData(ACCOUNTS_KEY, next);
      return { before: a.balance, after: next.find((n) => n.id === a.id)!.balance! };
    },
    mutationFn: async (vars: CreateSpendVars, { meta }): Promise<SpendDto> => {
      assertOwner(vars.ownerId, owner());
      const { sendSpend } = await import('./send-spend');
      return sendSpend(qc, api, vars, meta);
    },
    onSuccess: async (saved: SpendDto, vars: CreateSpendVars, patch: Patch | undefined) => {
      if (vars.ownerId === owner()) {
        const { keepSpend } = await import('./send-spend');
        if (vars.ownerId === owner()) keepSpend(qc, saved, vars, patch);
      }
    },
    onError: (_e: unknown, vars: CreateSpendVars, patch: Patch | undefined) => {
      if (vars.ownerId !== owner()) return;
      if (_e instanceof ApiError && _e.code === 'spend_balance_changed' && _e.current) {
        const account = _e.current as AccountDto;
        qc.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
          list?.map((a) => (a.id === account.id ? account : a)),
        );
        return;
      }
      if (patch)
        qc.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
          list?.map((a) =>
            a.id === vars.input.accountId && a.balance === patch.after
              ? { ...a, balance: patch.before }
              : a,
          ),
        );
    },
    onSettled: () => invalidateWhenDrained(qc, JOURNAL_SCOPE.id, [ACCOUNTS_KEY]),
  });
}
