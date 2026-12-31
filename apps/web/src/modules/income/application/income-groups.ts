import type { IncomeSourceDto } from '@magermoney/contracts';
import {
  type Money,
  isActiveOn,
  netMonthly,
  sumIncome,
  type CurrencyRegistry,
  type IncomeSource,
  type IsoDate,
  type RateTable,
} from '@magermoney/domain';
import { toIncomeSource } from '../domain/mappers';

/** What a source brings per month, in its own currency. */
export interface IncomeRowModel {
  source: IncomeSource;
  net: Money;
}

/**
 * A personal source with pay days is money with a
 * date on it; one without is money that will arrive, some time this month. They
 * plan differently. Separate income has no subtotal in the plan.
 */
export type IncomeGroupKind = 'scheduled' | 'irregular' | 'separate';

export interface IncomeGroup {
  kind: IncomeGroupKind;
  rows: IncomeRowModel[];
  /** Net monthly total of the group in the display currency. */
  total: Money;
}

export interface IncomeGroups {
  groups: IncomeGroup[];
  /** Net monthly income of every current personal source, in the display currency. */
  net: Money;
  /** Not started yet, the nearest first. In no total. */
  later: IncomeRowModel[];
  ended: IncomeSource[];
  unconvertible: IncomeSource[];
}

/** Primary first, then by name: the primary source is the one the dashboard counts days to. */
const byPrimaryThenName = (a: IncomeSource, b: IncomeSource) =>
  Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name);

/** Pure: the Income segment. Undefined while rates or the display currency are missing. */
export function groupIncome(
  dtos: readonly IncomeSourceDto[],
  table: RateTable | undefined,
  registry: CurrencyRegistry,
  display: string,
  today: IsoDate,
): IncomeGroups | undefined {
  const currency = registry.get(display);
  if (!table || currency.isErr()) return undefined;
  const all = dtos.map((d) => toIncomeSource(d, registry));
  /* Today's, by the rule of every plan figure (CONTEXT.md, Active period). */
  const current = all.filter((s) => isActiveOn(s, today));
  const unconvertible: IncomeSource[] = [];

  const groups: IncomeGroup[] = [];
  for (const kind of ['scheduled', 'irregular', 'separate'] as const) {
    const sources = current
      .filter(
        (s) => kind === (s.separate ? 'separate' : s.payDays.length ? 'scheduled' : 'irregular'),
      )
      .sort(byPrimaryThenName);
    /* An empty group is a heading over nothing, so it is not a group at all. */
    if (sources.length === 0) continue;
    const { net, lost } = sumIncome(kind === 'separate' ? [] : sources, table, currency.value);
    /* Countable or not, it stays a row: what it brings is simply unknown here. */
    unconvertible.push(...lost.map(({ source }) => source));
    groups.push({
      kind,
      rows: sources.map((source) => ({ source, net: netMonthly(source) })),
      total: net.money(),
    });
  }

  return {
    groups,
    /* Not the subtotals added up: those are divided already (see `IncomeTotal`). */
    net: sumIncome(
      current.filter((s) => !s.separate),
      table,
      currency.value,
    ).net.money(),
    later: all
      .filter((s) => s.activeFrom > today)
      .sort((a, b) => a.activeFrom.localeCompare(b.activeFrom) || byPrimaryThenName(a, b))
      .map((source) => ({ source, net: netMonthly(source) })),
    ended: all.filter((s) => s.activeTo !== null && s.activeTo < today).sort(byPrimaryThenName),
    unconvertible,
  };
}
