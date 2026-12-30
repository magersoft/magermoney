import type { AccountDto, BalanceEntryDto, UpdateBalanceInput } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';

/** Whether a person wrote this balance down themselves. */
export const isStated = ({ origin, bySpend }: BalanceEntryDto): boolean =>
  origin === 'manual' && !bySpend;

/** One Account's balance moving by an amount — positive, or negative for money leaving it. */
export interface BalanceShift {
  accountId: string;
  by: Decimal;
}

/**
 * The accounts list as it will be once a write lands: each named Account moved
 * by what the write adds to or takes from it. The income and transfers modules
 * patch balances with this while their write is on its way. Decimal, never a
 * float (ADR 0001); the balance goes back as the string the DTO carries.
 */
export function shiftBalances(
  list: readonly AccountDto[] | undefined,
  shifts: readonly BalanceShift[],
): AccountDto[] {
  return (list ?? []).map((account) => {
    const moves = shifts.filter((s) => s.accountId === account.id);
    if (moves.length === 0) return account;
    const balance = moves.reduce((sum, s) => sum.plus(s.by), new Decimal(account.balance ?? '0'));
    return { ...account, balance: balance.toFixed() };
  });
}

/** The journal with one entry corrected. Fields the edit leaves out keep their values, as the API keeps them. */
export function editedJournal(
  journal: readonly BalanceEntryDto[],
  entryId: string,
  input: UpdateBalanceInput,
): BalanceEntryDto[] {
  return journal.map((e) =>
    e.id === entryId
      ? {
          ...e,
          ...(input.amount !== undefined ? { amount: input.amount } : {}),
          ...(input.recordedAt !== undefined ? { recordedAt: input.recordedAt } : {}),
          ...(input.note !== undefined ? { note: input.note } : {}),
        }
      : e,
  );
}

/**
 * The account as the journal now says it stands: its balance is the newest
 * entry's, and with no entry left it has none. The last one the owner wrote
 * themselves may be further down.
 */
export const standingOf = (
  account: AccountDto,
  journal: readonly BalanceEntryDto[],
): AccountDto => ({
  ...account,
  balance: journal[0]?.amount ?? null,
  balanceRecordedAt: journal[0]?.recordedAt ?? null,
  balanceDeclaredAt: journal.find(isStated)?.recordedAt ?? null,
});
