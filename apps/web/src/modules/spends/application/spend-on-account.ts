import type { AccountDto, SpendDto, SpendSeen } from '@magermoney/contracts';
import {
  Decimal,
  Money,
  isLater,
  type CurrencyRegistry,
  type IsoDate,
  type RateTable,
} from '@magermoney/domain';
import { localDay } from '@/shared/dates/today';

/** What an edit leaves of a Spend, as far as the Account knows it. */
export interface SpendAnswer {
  amount: string;
  currency: string;
  spentOn: string;
  way: SpendDto['way'];
}

/** What a corrected or deleted Spend does to its Account, said before the press. */
export type OnAccount =
  /** The balance it will have; `about`, where the server has yet to put a price on it. */
  | { kind: 'moves'; to: Money; about: boolean }
  | { kind: 'same' }
  /** A balance was written by hand after the Spend, and has it in it already. */
  | { kind: 'absorbed' }
  /** It moves, and nobody can say to what: there is no rate, or no balance. */
  | { kind: 'unknown' };

/** Whether it still moves the Account: nothing written by hand has come after it. */
export const isLive = (spend: SpendDto, { stated }: AccountDto): boolean =>
  spend.way !== 'balance' && (!stated || isLater(spend.createdAt, stated.at));

const price = ({
  amount,
  currency,
  spentOn,
}: Pick<SpendAnswer, 'amount' | 'currency' | 'spentOn'>) =>
  `${new Decimal(amount).toFixed()} ${currency} ${spentOn}`;

/**
 * The rule of the server (`reconcile`): the Account is brought to what its Spends are
 * to take. `next` is null for a deletion.
 */
export function afterSpend(
  spend: SpendDto,
  account: AccountDto,
  next: SpendAnswer | null,
  table: RateTable | undefined,
  registry: CurrencyRegistry,
): OnAccount {
  if (spend.way === 'balance') return { kind: 'same' };
  if (!isLive(spend, account)) return { kind: 'absorbed' };
  const currency = registry.get(account.currency);
  if (currency.isErr() || account.balance === null) return { kind: 'unknown' };
  const money = (amount: string) => Money.of(amount, currency.value);
  const nothing = Money.zero(currency.value);
  const taken = spend.way === 'debit' ? money(spend.accountAmount) : nothing;

  let due = nothing;
  let about = false;
  if (next?.way === 'debit') {
    /* What the server wrote stays for as long as the price is the same. */
    if (price(next) === price(spend)) due = money(spend.accountAmount);
    else if (next.currency === account.currency) due = money(next.amount);
    else {
      const typed = registry.get(next.currency);
      const converted =
        table && typed.isOk()
          ? table.convert(Money.of(next.amount, typed.value), account.currency)
          : undefined;
      if (!converted?.isOk()) return { kind: 'unknown' };
      due = converted.value.round();
      about = true;
    }
  }
  const by = taken.subtract(due)._unsafeUnwrap();
  if (by.isZero()) return { kind: 'same' };
  return { kind: 'moves', to: money(account.balance).add(by)._unsafeUnwrap(), about };
}

/** The entries of the journal the promise was worked out from: the server refuses it over others. */
export const seenOf = ({ current, stated }: AccountDto): SpendSeen => ({
  current: current ?? null,
  stated: stated ? { id: stated.id, version: stated.version } : null,
});

/**
 * Whether money for a Spend of this day is still to be taken: later than the last
 * balance written by hand, yes; earlier, no; and of the same day only the person knows.
 */
export function wayOn(
  spentOn: IsoDate,
  { stated }: AccountDto,
  dayOf: (at: string) => IsoDate = localDay,
): 'debit' | 'counted' | 'ask' {
  if (!stated) return 'debit';
  const day = dayOf(stated.at);
  if (spentOn === day) return 'ask';
  return spentOn > day ? 'debit' : 'counted';
}
