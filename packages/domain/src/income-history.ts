import { firstOfMonth, monthOf, toIso } from './calendar.js';
import type { Currency } from './currency.js';
import type { Inflow } from './inflow.js';
import { Money } from './money.js';
import { inflowValue, type RateHistory } from './rate-history.js';
import type { IsoDate } from './rate.js';

interface LegacyIncome {
  month: IsoDate;
  usd: string;
  eur: string;
  rub: string;
  usdRub: string;
  eurUsd: string;
}
interface Source {
  id: string;
  name: string;
  separate: boolean;
}
interface IncomeBook {
  legacy: readonly LegacyIncome[];
  sources: readonly Source[];
  inflows: readonly Inflow[];
  historyOn: (day: IsoDate) => RateHistory;
  display: Currency;
  today: IsoDate;
  hidden: boolean;
}

type Total = Money | null;
interface Entry extends Source {
  day: IsoDate;
  total: Total;
}
export interface IncomeMonth {
  date: IsoDate;
  kind: 'sheet' | 'journal' | 'future' | 'unknown';
  total: Total;
  entries: Entry[];
  /** A superseded sheet amount explains a change, never contributes to a total. */
  replaced?: Total;
}

/** Calendar income only. No close or plan reads this book. While masked,
 * only dates and membership are read. Zero placeholders go to the mask. */
export function incomeHistory({
  legacy,
  sources,
  inflows,
  historyOn,
  display,
  today,
  hidden,
}: IncomeBook) {
  const zero = Money.zero(display);
  const sum = (rows: readonly { total: Total }[]) => {
    if (hidden) return zero;
    let value = zero;
    for (const row of rows) {
      if (!row.total) return null;
      value = value.add(row.total)._unsafeUnwrap();
    }
    return value;
  };
  const sheet = new Map(legacy.filter((r) => r.month <= today).map((r) => [r.month, r]));
  const journal = new Map<IsoDate, Entry[]>();
  const names = new Map(sources.map((s) => [s.id, s]));
  for (const f of inflows) {
    if (f.receivedOn > today) continue;
    const date = firstOfMonth(f.receivedOn);
    const entries = journal.get(date) ?? [];
    entries.push({
      ...names.get(f.incomeSourceId)!,
      day: f.receivedOn,
      total: hidden ? zero : inflowValue(f, historyOn(f.receivedOn), display).unwrapOr(null),
    });
    journal.set(date, entries);
  }
  const first = [...journal.keys()].sort()[0];
  const lastOld = [...sheet.keys()].sort().at(-1);
  function sheetTotal(row: LegacyIncome): Total {
    if (hidden) return zero;
    const code = display.code;
    return code === 'USD' || code === 'EUR' || code === 'RUB'
      ? Money.of(row[code.toLowerCase() as 'usd' | 'eur' | 'rub'], display)
      : null;
  }
  function month(date: IsoDate): IncomeMonth {
    const entries = journal.get(date);
    const row = sheet.get(date);
    if (entries)
      return {
        date,
        kind: 'journal',
        entries: entries.sort((a, b) => a.day.localeCompare(b.day)),
        total: sum(entries),
        ...(row ? { replaced: sheetTotal(row) } : {}),
      };
    if (row) return { date, kind: 'sheet', entries: [], total: sheetTotal(row) };
    if (date > today) return { date, kind: 'future', entries: [], total: null };
    if (first && date >= first && (!lastOld || date > lastOld))
      return { date, kind: 'journal', entries: [], total: zero };
    return { date, kind: 'unknown', entries: [], total: null };
  }
  const dates = [...sheet.keys(), ...journal.keys()];
  const numbers = [...new Set(dates.map((d) => monthOf(d).year))].sort((a, b) => a - b);
  const annual = numbers.map((year) => {
    const months = Array.from({ length: 12 }, (_, i) => month(toIso(year, i + 1, 1)));
    const known = months.filter((m) => m.kind === 'sheet' || m.kind === 'journal');
    const imported = known.filter((m) => m.kind === 'sheet');
    const entries = months.flatMap((m) => m.entries);
    const total = sum(known);
    const average = total && !hidden ? Money.of(total.amount.div(known.length), display) : total;
    const separate = sources
      .filter((s) => s.separate)
      .flatMap((s) => {
        const rows = entries.filter((e) => e.id === s.id);
        return rows.length ? [{ ...s, total: sum(rows) }] : [];
      });
    const current = year === monthOf(today).year;
    return {
      year,
      months,
      total,
      average,
      current,
      count: known.length,
      complete: !current && known.length === 12,
      sheet: imported.length ? sheet.get(imported[0]!.date)! : null,
      imported: sum(imported),
      mine: sum(entries.filter((e) => !e.separate)),
      separate,
      live: entries.length > 0,
    };
  });
  const years = annual.map((row, i) => {
    const prev = annual[i - 1];
    const change =
      !hidden &&
      row.complete &&
      row.total &&
      prev?.complete &&
      prev.year === row.year - 1 &&
      prev.total &&
      !prev.total.isZero()
        ? row.total.amount.minus(prev.total.amount).times(100).div(prev.total.amount)
        : null;
    return { ...row, change };
  });
  return { years, total: sum(years) };
}
export type IncomeYear = ReturnType<typeof incomeHistory>['years'][number];
