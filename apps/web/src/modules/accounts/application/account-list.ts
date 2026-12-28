import type { AccountDto } from '@magermoney/contracts';
import { Money, groupByProvider, type Account } from '@magermoney/domain';
import type { ConvertToDisplay } from '@/modules/rates';
import { balanceAge, OLD_AFTER } from './balance-age';

/** One account as a line of the list: everything the row writes, worked out. */
export interface AccountListRow {
  id: string;
  name: string;
  kind: Account['kind'];
  /** Said about credit cards only: it is why the balance may be below zero. */
  credit: boolean;
  last4: string | null;
  /** Only in the archive: elsewhere the heading over the row says it. */
  bank: string | null;
  /** Only where it tells accounts of one provider apart. */
  country: string | null;
  /** Kept on the Home screen by its owner. */
  pinned: boolean;
  balance: Money;
  /** False where nobody has written a balance down yet: that is not a zero. */
  written: boolean;
  /** How many days ago it was written, once that is long; null while it is not. */
  oldFor: number | null;
  /** `undefined`: it is in the display currency already. `null`: there is no rate. */
  converted: Money | null | undefined;
}

export interface ProviderSection {
  /** Empty for accounts with no provider: the screen says so in its own words. */
  bank: string;
  rows: AccountListRow[];
  /** Only for two accounts and more, and only when every one of them has a rate. */
  total: Money | null;
  /** Whether every one of them has a balance written down: without it the total is not all of it. */
  written: boolean;
}

const lastFour = (text: string | null) => text?.replace(/\D/g, '').slice(-4) || null;

function toRow(
  account: Account,
  dto: AccountDto | undefined,
  convert: ConvertToDisplay,
  display: string,
): AccountListRow {
  const age = dto && dto.archivedAt === null ? balanceAge(dto) : null;
  return {
    id: account.id,
    name: account.name,
    kind: account.kind,
    credit: account.kind === 'card' && account.cardType === 'credit',
    last4: account.kind === 'card' ? lastFour(dto?.cardLast4 ?? null) : null,
    bank: null,
    country: null,
    pinned: account.isPinned,
    balance: account.balance,
    written: dto?.balance !== null,
    oldFor: age !== null && age >= OLD_AFTER ? age : null,
    converted:
      account.balance.currency.code === display
        ? undefined
        : convert(account.balance).unwrapOr(null),
  };
}

const byId = (dtos: readonly AccountDto[]) => new Map(dtos.map((d) => [d.id, d]));

/**
 * The accounts by provider, in the order the owner gave them: a provider stands
 * where its first account does, and the accounts inside keep their own order.
 * No order here depends on an amount, so hiding amounts moves nothing.
 */
export function accountSections(
  accounts: readonly Account[],
  dtos: readonly AccountDto[],
  convert: ConvertToDisplay,
  display: string,
): ProviderSection[] {
  const known = byId(dtos);
  return groupByProvider(accounts).map((group) => {
    const rows = group.accounts.map((a) => toRow(a, known.get(a.id), convert, display));
    const abroad = group.accounts.some((a) => a.country !== group.country);
    return {
      bank: group.bank.trim(),
      rows: abroad ? rows.map((row, i) => ({ ...row, country: group.accounts[i]!.country })) : rows,
      total: rows.length < 2 ? null : sum(rows),
      written: rows.every((row) => row.written),
    };
  });
}

function sum(rows: readonly AccountListRow[]): Money | null {
  const worth = rows.map((row) => (row.converted === undefined ? row.balance : row.converted));
  return worth.reduce<Money | null>(
    (total, money) => (total && money ? total.add(money)._unsafeUnwrap() : null),
    worth[0] ? Money.zero(worth[0].currency) : null,
  );
}

/** The archive: outside the groups, so every row names its provider itself. */
export function archivedRows(
  accounts: readonly Account[],
  dtos: readonly AccountDto[],
  convert: ConvertToDisplay,
  display: string,
): AccountListRow[] {
  const known = byId(dtos);
  return accounts.map((a) => ({
    ...toRow(a, known.get(a.id), convert, display),
    bank: a.bank.trim() || null,
  }));
}
