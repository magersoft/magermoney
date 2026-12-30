import { describe, expect, it } from 'vitest';
import { CurrencyRegistry, Decimal, RateTable, type Snapshot } from '@magermoney/domain';
import { buildBudgetTab, type BudgetTabInput } from '../src/modules/plan/application/budget-tab.js';
import {
  BUDGETS,
  CLOTHES,
  FOOD,
  OUT,
  SPENDS,
  TAXI,
  budgetDto,
  spendDto,
  spendId,
} from './fixtures/spends.js';

const registry = CurrencyRegistry.sample();
const rate = (base: string, value: string) => ({
  base,
  quote: 'USD' as const,
  date: '2026-12-30',
  value: new Decimal(value),
  source: 'api' as const,
});
const table = new RateTable('2026-12-30', [rate('EUR', '1.25')], registry);
const closedOn = (takenOn: string) =>
  ({ kind: 'closed', takenOn, takenAt: `${takenOn}T18:00:00.000Z` }) as Snapshot;
const tab = (over: Partial<BudgetTabInput> = {}) =>
  buildBudgetTab({
    budgets: BUDGETS,
    spends: SPENDS,
    snapshots: [closedOn('2026-12-12')],
    table,
    registry,
    display: 'EUR',
    today: '2026-12-30',
    ...over,
  })!;
const text = (m: { toString(): string } | null | undefined) => m && m.toString();

describe('the Budgets tab', () => {
  it('says what is left of the limits and what is recorded since the close', () => {
    const model = tab();
    expect(model.period).toMatchObject({ from: '2026-12-13', to: '2027-01-12', late: false });
    expect(text(model.left)).toBe('465.33');
    expect(text(model.recorded)).toBe('494.67');
    expect(model.lines.map((l) => [l.budget.id, text(l.spending?.left)])).toEqual([
      [FOOD, '217.6'],
      [OUT, '136.23'],
      [CLOTHES, '100'],
      [TAXI, '11.5'],
    ]);
    expect(text(model.loose)).toBe('0');
    expect(model.unpriced).toEqual([]);
  });

  it('counts an exceeded limit against the others, and what an ended Budget took as recorded', () => {
    const model = tab({
      budgets: [
        ...BUDGETS.slice(0, 3),
        budgetDto(OUT, 'Рестораны', '300', { activeTo: '2026-12-20' }),
      ],
      spends: [...SPENDS, spendDto(6, { budgetId: TAXI, amount: '31.50' })],
    });
    expect(model.lines.find((l) => l.budget.id === TAXI)!.spending).toMatchObject({ over: true });
    /* 217,60 + 100 − 20; the ended one is in no limit. */
    expect(text(model.left)).toBe('297.6');
    expect(text(model.recorded)).toBe('526.17');
  });

  it('counts only the period, and tells how long a late one has run', () => {
    const old = spendDto(7, { budgetId: FOOD, spentOn: '2026-12-12' });
    old.createdAt = '2026-12-12T10:00:00.000Z';
    expect(text(tab({ spends: [...SPENDS, old] }).recorded)).toBe('494.67');
    const late = tab({ today: '2027-01-29' });
    expect(late.period).toMatchObject({ to: '2027-01-12', late: true });
    expect(late.days).toBe(48);
    expect(text(late.recorded)).toBe('494.67');
    /* With no close it is the calendar month. */
    expect(tab({ snapshots: [] }).period).toMatchObject({
      from: '2026-12-01',
      to: '2026-12-31',
      late: false,
    });
  });

  it('knows zero recorded from not knowing', () => {
    expect(text(tab({ spends: [] }).recorded)).toBe('0');
    expect(text(tab({ spends: [] }).left)).toBe('960');
    const unknown = tab({ spends: null });
    expect(unknown).toMatchObject({ known: false, left: null, recorded: null, loose: null });
    expect(unknown.lines.every((l) => l.spending === null)).toBe(true);
  });

  it('leaves out what has no rate, and names it', () => {
    const lari = spendId(74);
    const model = tab({
      budgets: [...BUDGETS, budgetDto(lari, 'Отпуск', '900', { currency: 'GEL' })],
      spends: [
        ...SPENDS,
        spendDto(8, { budgetId: lari, amount: '50', currency: 'GEL' }),
        spendDto(9, { amount: '7', currency: 'GEL' }),
        spendDto(10, { amount: '12.50', currency: 'USD' }),
      ],
    });
    expect(text(model.left)).toBe('465.33');
    expect(text(model.recorded)).toBe('494.67');
    expect(model.unpriced).toEqual(['Отпуск', 'GEL']);
    expect(model.lines.at(-1)).toMatchObject({ budget: { name: 'Отпуск' } });
    expect(text(model.lines.at(-1)!.spending!.left)).toBe('850');
    expect(text(model.loose)).toBe('10');
    expect(model.codes.sort()).toEqual(['EUR', 'USD']);
  });

  it('gives no sum where none of it has a rate, instead of a zero', () => {
    const model = tab({
      budgets: [budgetDto(FOOD, 'Продукты', '900', { currency: 'GEL' })],
      spends: [
        spendDto(8, { budgetId: FOOD, amount: '50', currency: 'GEL' }),
        spendDto(9, { amount: '7', currency: 'GEL' }),
      ],
    });
    expect([model.known, model.left, model.recorded, model.loose]).toEqual([
      true,
      null,
      null,
      null,
    ]);
  });

  it('counts the Spends without a Budget from the same list and for the same days', () => {
    const loose = [
      spendDto(11, { spentOn: '2026-11-02', amount: '9' }),
      spendDto(12, { spentOn: '2026-12-13', amount: '30' }),
      spendDto(13, { spentOn: '2026-12-30', amount: '24' }),
    ];
    expect(text(tab({ spends: [...SPENDS, ...loose] }).loose)).toBe('54');
    expect(tab({ budgets: [], spends: loose })).toMatchObject({ left: null, known: true });
    expect(text(tab({ budgets: [], spends: loose }).loose)).toBe('54');
  });

  it('has no sum and no day while the closes are not known', () => {
    const model = tab({ snapshots: null });
    expect(model).toMatchObject({
      period: null,
      known: false,
      left: null,
      recorded: null,
      loose: null,
    });
    expect(model.lines.map((l) => l.spending)).toEqual([null, null, null, null]);
  });
});

it('includes a queued purchase in its own budget and an unassigned one only in loose spending', () => {
  const purchase = { ...spendDto(7, { budgetId: FOOD, amount: '18' }), pending: true };
  const loose = { ...spendDto(8, { amount: '9' }), pending: true };
  const model = tab({ spends: [...SPENDS, purchase, loose] });
  expect(text(model.left)).toBe('447.33');
  expect(text(model.recorded)).toBe('512.67');
  expect(text(model.loose)).toBe('9');
  expect(model.pending).toEqual(new Set([FOOD, null]));
});
it('does not count a queued purchase that has no price in its budget as zero', () => {
  const purchase = {
    ...spendDto(7, { budgetId: FOOD, currency: 'GEL', budgetAmount: null }),
    pending: true,
  };
  const model = tab({ spends: [...SPENDS, purchase] });
  expect(model.left).toBeNull();
  expect(model.recorded).toBeNull();
  expect(model.lines.find((l) => l.budget.id === FOOD)?.spending).toBeNull();
  expect(text(model.lines.find((l) => l.budget.id === OUT)?.spending?.left)).toBe('136.23');
});
