import type { SnapshotDto } from '@magermoney/contracts';
import {
  Decimal,
  Money,
  parseMonthKey,
  type Currency,
  type CurrencyRegistry,
  type Snapshot,
} from '@magermoney/domain';

const fallback = (code: string): Currency => ({ code, kind: 'fiat', scale: 2 });

/**
 * DTO → domain. A closed month's rates are all dated the day it was taken,
 * which the DTO leaves implicit. An unknown currency still gets a Money
 * (scale 2), and the month result then reports it as unconvertible.
 */
export function toSnapshot(dto: SnapshotDto, registry: CurrencyRegistry): Snapshot {
  const money = (amount: string, code: string) =>
    Money.of(amount, registry.get(code).unwrapOr(fallback(code)));
  // The schema refuses anything that is not a month.
  const month = parseMonthKey(dto.month)!;
  if (dto.kind === 'legacy')
    return {
      id: dto.id,
      month,
      kind: 'legacy',
      takenOn: dto.takenOn,
      totals: dto.totals.map((t) => money(t.amount, t.currency)),
      comment: dto.comment,
    };
  // A closed month always has its day: the database refuses one without it.
  const takenOn = dto.takenOn!;
  return {
    id: dto.id,
    month,
    kind: 'closed',
    takenOn,
    takenAt: dto.takenAt ?? null,
    balances: dto.balances.map((b) => ({
      accountId: b.accountId,
      amount: money(b.amount, b.currency),
    })),
    rates: dto.rates.map((r) => ({
      base: r.base,
      quote: 'USD',
      value: new Decimal(r.valueInUsd),
      date: takenOn,
      source: 'api',
    })),
    plannedOutgoUsd: dto.plannedOutgoUsd === null ? null : new Decimal(dto.plannedOutgoUsd),
    comment: dto.comment,
  };
}
