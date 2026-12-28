import { computed, type ComputedRef } from 'vue';
import { Decimal, Money, type IsoDate } from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';
import { useCurrencyRegistry } from '@/modules/currencies';
import { isStaleRate } from '../domain';
import { oldestRate } from './oldest-rate';
import { useRates } from './use-rates';

export interface RateSuggestion {
  /** The exact decimal string, in the smallest coin of the currency asked for. */
  value: string;
  /** The day of the older of the two rates it rests on. */
  date: IsoDate;
  stale: boolean;
}

/**
 * What an amount comes to in another currency by the rates we have, for a field
 * the person fills in themselves. Only an offer: what really arrived is known
 * to them alone, and nothing here writes it (ADR 0002). Null with no rate, and
 * while amounts are hidden: it would be worked out from one.
 */
export function useRateSuggestion(
  asked: () => { amount: string; from: string; to: string } | undefined,
): ComputedRef<RateSuggestion | null> {
  const { table, rows } = useRates();
  const registry = useCurrencyRegistry();
  return computed(() => {
    if (amountsHidden() || !table.value) return null;
    const { amount, from, to } = asked() ?? { amount: '', from: '', to: '' };
    if (amount === '' || from === to || !new Decimal(amount).gt(0)) return null;
    const currency = registry.value.get(from).unwrapOr(undefined);
    const date = oldestRate(rows.value, [from, to]);
    if (!currency || !date) return null;
    const value = table.value
      .convert(Money.of(amount, currency), to)
      .map((money) => money.round())
      .unwrapOr(undefined);
    return value?.amount.gt(0) ? { value: value.toString(), date, stale: isStaleRate(date) } : null;
  });
}
