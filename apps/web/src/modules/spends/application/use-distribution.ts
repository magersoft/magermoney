import { useQueryClient } from '@tanstack/vue-query';
import { SpendDtoSchema, type SpendsFromBalanceInput } from '@magermoney/contracts';
import type { AccountDto } from '@magermoney/contracts';
import { putSpend } from './spend-lists';
import { ACCOUNTS_KEY } from '@/modules/accounts';
import { BUDGETS_KEY } from '@/modules/budgets';
import { useApi, useOwnerId } from '@/shared/api/use-api';
import { listOf, parse, sendAs } from '@/shared/api/client';
import { useIntent, idempotencyHeaders } from '@/shared/api/idempotency';
import { isReplayed } from '@/shared/api/replayed';
import { rereadAll } from '@/shared/api/refreshed';

/** Never queued. The original intent survives an unanswered request. */
export function useDistribution() {
  const client = useQueryClient();
  const api = sendAs(useApi(), useOwnerId()());
  const intent = useIntent<SpendsFromBalanceInput>('spends/from-balance');
  return async (input: SpendsFromBalanceInput) => {
    const saved = await intent.send(input, async (key, body) =>
      parse(
        await api.fetch('/spends/from-balance', {
          method: 'POST',
          headers: idempotencyHeaders(key),
          body: JSON.stringify(body),
        }),
        listOf(SpendDtoSchema),
      ),
    );
    if (!isReplayed(saved)) {
      for (const spend of saved) putSpend(client, spend);
      client.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (accounts) =>
        accounts?.map((a) =>
          saved.some((s) => s.accountId === a.id) ? { ...a, hasSpends: true } : a,
        ),
      );
    }
    // The first spend changes hasSpends. The account prefix also refreshes spend lists.
    const refresh = rereadAll(client, saved, undefined, ACCOUNTS_KEY, BUDGETS_KEY);
    if (isReplayed(saved)) await refresh;
    return saved;
  };
}
