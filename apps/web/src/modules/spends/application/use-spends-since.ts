import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { Money, type IsoDate, type SpendOnAccount } from '@magermoney/domain';
import { useAccounts } from '@/modules/accounts';
import { useCurrencyRegistry } from '@/modules/currencies';
import { PENDING_IDS_KEY, pendingId } from '@/shared/api/pending-ids';
import { spendsFrom } from './spend-lists';
import { useSpends } from './use-spends';
import { useWaitingSpends } from './waiting-spends';

/**
 * Every Spend of `from` or later, or learnt of since then, as the plan of the month
 * counts it, with the ones still waiting in the queue: a purchase made without a
 * connection is on the Account already. Null when the list never came.
 */
export function useSpendsSince(from: MaybeRefOrGetter<IsoDate>): {
  spends: ComputedRef<SpendOnAccount[] | null>;
  isLoading: ComputedRef<boolean>;
} {
  const client = useQueryClient();
  const { accounts } = useAccounts();
  const registry = useCurrencyRegistry();
  const read = useSpends(() => spendsFrom(toValue(from)));
  const waiting = useWaitingSpends();
  const money = (amount: string, code: string) =>
    registry.value
      .get(code)
      .map((currency) => Money.of(amount, currency))
      .unwrapOr(null);

  const spends = computed<SpendOnAccount[] | null>(() => {
    const list = read.spends.value;
    if (!list) return null;
    const held = new Map(accounts.value.map((a) => [a.id, a.currency]));
    const listed = new Set(list.map((s) => s.id));
    const sent = client.getQueryData<Record<string, string>>(PENDING_IDS_KEY);
    const all = [
      ...list.flatMap(({ accountId, accountAmount, spentOn, knownAt }) => {
        const code = held.get(accountId);
        return code ? [{ accountId, amount: money(accountAmount, code), spentOn, knownAt }] : [];
      }),
      /* One whose answer has come may be in the list before it has left the queue. */
      ...waiting.value
        .filter(({ key }) => !listed.has(sent?.[pendingId(key)] ?? ''))
        .map(({ input, at, accountAmount }) => ({
          accountId: input.accountId,
          amount:
            accountAmount === null
              ? null
              : accountAmount === undefined
                ? money(input.amount, input.currency)
                : money(accountAmount, held.get(input.accountId) ?? input.currency),
          spentOn: input.spentOn,
          knownAt: at,
        })),
    ];
    const known = all.flatMap(({ amount, ...s }) =>
      amount ? [{ ...s, accountAmount: amount }] : [],
    );
    return known.length === all.length ? known : null;
  });
  return { spends, isLoading: read.isLoading };
}
