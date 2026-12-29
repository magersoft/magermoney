import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateTable,
  addMonthsToDay,
  daysBetween,
  fundedMonths,
  goalOutlook,
  goalPace,
  goalProgress,
  goalReached,
  monthsUntil,
  type Account,
  type Goal,
  type IsoDate,
  type YearMonth,
} from '../src/index.js';

const registry = CurrencyRegistry.sample();
const c = (code: string) => registry.get(code)._unsafeUnwrap();
const EUR = c('EUR');
const table = new RateTable(
  '2026-12-27',
  [{ base: 'EUR', quote: 'USD', value: new Decimal('1.25'), date: '2026-12-27', source: 'api' }],
  registry,
);
const TODAY = '2026-12-27';

const goalOf = (target: string, over: Partial<Goal> = {}): Goal => ({
  id: 'g',
  name: 'Car',
  icon: null,
  color: null,
  target: Money.of(target, EUR),
  targetDate: null,
  achievedAt: null,
  archivedAt: null,
  sortOrder: 0,
  ...over,
});
const account = (id: string, balance: string, code = 'EUR'): Account => ({
  id,
  name: id,
  bank: 'B',
  country: 'DE',
  kind: 'bank_account',
  cardType: null,
  isSpending: false,
  isPinned: false,
  sortOrder: 0,
  archived: false,
  balance: Money.of(balance, c(code)),
});

/** The closings of the months up to November 2026, oldest first. */
const upToNovember = (count: number): YearMonth[] =>
  Array.from({ length: count }, (_, i) => {
    const index = 2026 * 12 + 10 - (count - 1 - i);
    return { year: Math.floor(index / 12), month: (index % 12) + 1 };
  });
const closed = (...totals: string[]) =>
  upToNovember(totals.length).map((month, i) => ({
    month,
    total: Money.of(totals[i]!, EUR),
    complete: true,
    unpriced: false,
    owing: false,
    held: [],
  }));

const outlook = (goal: Goal, balance: string, totals: string[], today: IsoDate = TODAY) => {
  const linked = [account('a', balance)];
  return goalOutlook(
    goal,
    goalProgress(goal, linked, table),
    linked.length,
    goalPace(closed(...totals)),
    today,
  );
};
const underway = (o: ReturnType<typeof goalOutlook>) => {
  if (o.kind !== 'underway') throw new Error(o.kind);
  return o;
};
const ahead = (o: ReturnType<typeof goalOutlook>) => {
  const { deadline } = underway(o);
  if (!deadline || deadline.state === 'passed') throw new Error('no deadline ahead');
  return deadline;
};

describe('fundedMonths', () => {
  const entry = (day: IsoDate, amount: string) => ({ day, amount });

  it('closes a month with the last balance written by its end', () => {
    const [october, november] = fundedMonths(
      EUR,
      [
        {
          currency: EUR,
          entries: [
            entry('2026-10-31', '100'),
            entry('2026-11-02', '150'),
            entry('2026-12-01', '900'),
          ],
        },
      ],
      table,
      upToNovember(2),
    );
    expect(october!.total?.toString()).toBe('100');
    expect(november!.total?.toString()).toBe('150');
  });

  it('knows nothing of a month before any account had a balance', () => {
    const [october, november] = fundedMonths(
      EUR,
      [{ currency: EUR, entries: [entry('2026-11-10', '5000')] }],
      table,
      upToNovember(2),
    );
    expect(october).toMatchObject({ total: null, complete: false, held: [] });
    expect(november).toMatchObject({ complete: true });
  });

  it('is not complete while one account is still unknown, and adds up the rest', () => {
    const [october] = fundedMonths(
      EUR,
      [
        { currency: EUR, entries: [entry('2026-09-01', '100')] },
        { currency: c('USD'), entries: [entry('2026-11-10', '5000')] },
      ],
      table,
      upToNovember(2),
    );
    expect(october!.total?.toString()).toBe('100');
    expect(october!.complete).toBe(false);
  });

  it('keeps the accounts apart by currency, one part for a currency', () => {
    const [november] = fundedMonths(
      EUR,
      [
        { currency: EUR, entries: [entry('2026-09-01', '100')] },
        { currency: c('USD'), entries: [entry('2026-09-01', '50')] },
        { currency: EUR, entries: [entry('2026-09-01', '7')] },
      ],
      table,
      upToNovember(1),
    );
    expect(november!.total?.toString()).toBe('147');
    expect(november!.held.map((h) => [h.code, h.value.toString()])).toEqual([
      ['EUR', '107'],
      ['USD', '40'],
    ]);
  });

  it('leaves out what has no rate, and is not complete without it', () => {
    const [november] = fundedMonths(
      EUR,
      [
        { currency: EUR, entries: [entry('2026-09-01', '100')] },
        { currency: c('BTC'), entries: [entry('2026-09-01', '1')] },
      ],
      table,
      upToNovember(1),
    );
    expect(november!.total?.toString()).toBe('100');
    expect(november).toMatchObject({ complete: false, unpriced: true });
  });

  it('says when what has no rate is a debt, in the months it was one', () => {
    const months = fundedMonths(
      EUR,
      [
        { currency: EUR, entries: [entry('2026-09-01', '100')] },
        {
          currency: c('BTC'),
          entries: [entry('2026-09-01', '1'), entry('2026-10-05', '-1'), entry('2026-11-05', '0')],
        },
        { currency: c('BTC'), entries: [entry('2026-09-01', '1')] },
        /* A debt that has a rate is counted, and there is nothing to warn of. */
        { currency: c('USD'), entries: [entry('2026-09-01', '-10')] },
      ],
      table,
      upToNovember(3),
    );
    expect(months.map((m) => [m.unpriced, m.owing])).toEqual([
      [true, false],
      [true, true],
      [true, false],
    ]);
  });

  it('tells a balance nobody wrote from one with no rate, month by month', () => {
    const months = fundedMonths(
      EUR,
      [{ currency: c('BTC'), entries: [entry('2026-11-10', '1')] }],
      table,
      upToNovember(2),
    );
    expect(months).toMatchObject([
      { total: null, complete: false, unpriced: false },
      { total: null, complete: false, unpriced: true },
    ]);
  });
});

describe('goalPace', () => {
  it('is the growth between the first and the last closing, and the months it took', () => {
    expect(goalPace(closed('1000', '1500', '3000'))).toMatchObject({
      months: 2,
      from: { year: 2026, month: 10 },
      to: { year: 2026, month: 11 },
    });
    expect(goalPace(closed('1000', '1500', '3000'))!.growth.toString()).toBe('2000');
  });

  it('looks at six closings and no further back', () => {
    const pace = goalPace(closed('1', '2', '3', '5000', '5600', '6200', '6800', '7400', '8000'))!;
    expect(pace.months).toBe(5);
    expect(pace.growth.toString()).toBe('3000');
  });

  it('is not known from one closing, nor from none', () => {
    expect(goalPace(closed('1000'))).toBeNull();
    expect(goalPace([])).toBeNull();
  });

  it('does not take an account that was written down today for money put aside', () => {
    const months = closed('100', '200', '9000');
    months[0]!.complete = false;
    months[1]!.complete = false;
    expect(goalPace(months)).toBeNull();
  });
});

describe('goalOutlook', () => {
  /* 8 400 to go and a year to do it in: 700 a month, on paper as here. */
  const year = goalOf('10000', { targetDate: '2027-12-27' });

  it('is on time at more than is needed, and says how much is', () => {
    const o = outlook(year, '1600', ['0', '800', '1600']);
    expect(ahead(o)).toMatchObject({ state: 'onTime', lateBy: null, lastMonth: false });
    expect(ahead(o).needed.toString()).toBe('700');
    expect(underway(o).monthly?.toString()).toBe('800');
    /* 8 400 at 800 a month is ten and a half months. */
    expect(underway(o).forecast).toEqual({ kind: 'date', on: '2027-11-12' });
  });

  it('is on time at exactly what is needed, thirds and all', () => {
    const thirds = goalOf('2000', { targetDate: '2027-03-27' });
    const o = outlook(thirds, '1000', ['0', '100', '200', '1000']);
    expect(ahead(o).state).toBe('onTime');
    expect(ahead(o).needed.toString()).toBe('334');
    expect(underway(o).monthly?.toString()).toBe('334');
    expect(underway(o).forecast).toEqual({ kind: 'date', on: '2027-03-27' });
  });

  it('says how late it will be, to a month', () => {
    const o = outlook(year, '1600', ['400', '800', '1200']);
    expect(underway(o).forecast).toEqual({ kind: 'date', on: '2028-09-27' });
    expect(ahead(o)).toMatchObject({ state: 'late', lateBy: 9 });
    expect(ahead(o).needed.toString()).toBe('700');
  });

  it('is late by less than a month without calling it a month', () => {
    const o = outlook(year, '1600', ['0', '690', '1380']);
    expect(ahead(o)).toMatchObject({ state: 'late', lateBy: 0 });
  });

  it('never shows the same amount as needed and as not enough', () => {
    const o = outlook(goalOf('8400.01', { targetDate: '2027-12-27' }), '0', ['0', '700']);
    expect(ahead(o).state).toBe('late');
    expect(ahead(o).needed.toString()).toBe('701');
    expect(underway(o).monthly?.toString()).toBe('700');
  });

  it('is late with no month to name when the money stands still or goes down', () => {
    for (const totals of [
      ['500', '500'],
      ['900', '500'],
    ]) {
      const o = outlook(year, '500', totals);
      expect(underway(o).forecast).toEqual({ kind: 'none', reason: 'not_advancing' });
      expect(ahead(o)).toMatchObject({ state: 'late', lateBy: null });
    }
  });

  it('names no month more than fifty years off', () => {
    const o = outlook(year, '1', ['0', '1']);
    expect(underway(o).forecast).toEqual({ kind: 'none', reason: 'too_far' });
    expect(ahead(o)).toMatchObject({ state: 'late', lateBy: null });
    const fifty = outlook(goalOf('601'), '1', ['0', '1']);
    expect(underway(fifty).forecast).toEqual({ kind: 'date', on: '2076-12-27' });
  });

  it('does not judge without a history, and still says how much is needed', () => {
    const o = outlook(year, '1600', ['1600']);
    expect(underway(o)).toMatchObject({
      forecast: { kind: 'none', reason: 'not_enough_history' },
      monthly: null,
    });
    expect(ahead(o).state).toBe('unclear');
    expect(ahead(o).needed.toString()).toBe('700');
  });

  it('counts what is needed for a goal without accounts too', () => {
    const goal = goalOf('1200', { targetDate: '2027-12-27' });
    const o = goalOutlook(goal, goalProgress(goal, [], table), 0, null, TODAY);
    expect(underway(o).forecast).toEqual({ kind: 'none', reason: 'no_accounts' });
    expect(ahead(o).state).toBe('unclear');
    expect(ahead(o).needed.toString()).toBe('100');
  });

  it('asks for all of it when less than a month is left', () => {
    for (const targetDate of ['2027-01-20', TODAY]) {
      const o = outlook(goalOf('2000', { targetDate }), '1600', ['0', '800', '1600']);
      expect(ahead(o).lastMonth).toBe(true);
      expect(ahead(o).needed.toString()).toBe('400');
    }
    /* 400 at 800 a month is half a month. */
    expect(
      ahead(outlook(goalOf('2000', { targetDate: '2027-01-20' }), '1600', ['0', '800', '1600']))
        .state,
    ).toBe('onTime');
    expect(
      ahead(outlook(goalOf('2000', { targetDate: TODAY }), '1600', ['0', '800', '1600'])).state,
    ).toBe('late');
  });

  it('asks for nothing a month once the day has passed, and keeps the forecast', () => {
    const o = underway(
      outlook(goalOf('10000', { targetDate: '2026-12-26' }), '1600', ['0', '800', '1600']),
    );
    expect(o.deadline).toEqual({ state: 'passed', on: '2026-12-26' });
    expect(o.forecast.kind).toBe('date');
  });

  it('has no deadline to speak of where there is none', () => {
    const o = underway(outlook(goalOf('10000'), '1600', ['0', '800', '1600']));
    expect(o.deadline).toBeNull();
    expect(o.monthly?.toString()).toBe('800');
  });

  it('is reached, with what is over, whatever the pace and the day', () => {
    const o = outlook(goalOf('1000', { targetDate: '2020-01-01' }), '1400', ['1000', '1400']);
    expect(o.kind).toBe('reached');
    expect(o.kind === 'reached' && o.over.toString()).toBe('400');
  });

  it('is reached when what is left is less than the currency can show', () => {
    const goal = goalOf('800', { targetDate: '2027-12-27' });
    const o = outlook(goal, '799.996', ['0', '799.996']);
    expect(o.kind === 'reached' && o.over.toString()).toBe('0');
  });

  it('was reached once, and forecasts nothing after that', () => {
    const o = outlook(
      goalOf('1000', { achievedAt: '2026-11-05T10:00:00.000Z', targetDate: '2027-12-27' }),
      '900',
      ['0', '900'],
    );
    expect(o).toMatchObject({ kind: 'wasReached', at: '2026-11-05T10:00:00.000Z' });
    expect(o.kind === 'wasReached' && o.short?.toString()).toBe('100');
  });

  it('says nothing while an account has no rate or no balance', () => {
    const goal = goalOf('1000', { targetDate: '2027-12-27' });
    const btc = [account('a', '10'), account('b', '1', 'BTC')];
    const noRate = goalOutlook(
      goal,
      goalProgress(goal, btc, table),
      2,
      goalPace(closed('0', '10')),
      TODAY,
    );
    expect(noRate).toMatchObject({ kind: 'unknown', unconvertible: [{ id: 'b' }], unwritten: [] });
    const blank = goalOutlook(
      goal,
      goalProgress(goal, [account('a', '0')], table, ['a']),
      1,
      null,
      TODAY,
    );
    expect(blank).toMatchObject({ kind: 'unknown', unconvertible: [], unwritten: [{ id: 'a' }] });

    const done = { ...goal, achievedAt: '2026-11-05T10:00:00.000Z' };
    const once = goalOutlook(done, goalProgress(done, btc, table), 2, null, TODAY);
    expect(once).toMatchObject({ kind: 'wasReached', short: null });
  });

  it('does not call a goal reached over a debt it cannot count', () => {
    const goal = goalOf('2000');
    const with_ = (other: string, over: Partial<Goal> = {}) => {
      const g = { ...goal, ...over };
      const progress = goalProgress(g, [account('a', '2100'), account('b', other, 'BTC')], table);
      return { reached: goalReached(progress), said: goalOutlook(g, progress, 2, null, TODAY) };
    };
    expect(with_('-1')).toMatchObject({
      reached: false,
      said: { kind: 'unknown', unconvertible: [{ id: 'b' }] },
    });
    /* More money, however much, only adds to what is there. */
    expect(with_('1')).toMatchObject({ reached: true, said: { kind: 'reached' } });
    expect(with_('0')).toMatchObject({ reached: true, said: { kind: 'reached' } });
    const at = '2026-11-05T10:00:00.000Z';
    expect(with_('-1', { achievedAt: at }).said).toEqual({ kind: 'wasReached', at, short: null });
  });

  it('is late by the nearest month', () => {
    /* 100 a month, wanted in a month: what is over it is the lateness, 31 days to the month. */
    const by = (left: string) =>
      ahead(outlook(goalOf(left, { targetDate: '2027-01-27' }), '0', ['0', '100'])).lateBy;
    expect(['200', '240', '260', '340', '360'].map(by)).toEqual([1, 1, 2, 2, 3]);
  });

  it('counts a debt on the accounts as more to save', () => {
    const o = outlook(goalOf('1000', { targetDate: '2027-12-27' }), '-200', ['-400', '-200']);
    expect(ahead(o).needed.toString()).toBe('100');
    expect(ahead(o).state).toBe('onTime');
  });

  it('advises whole units, and both amounts so that they compare as the exact ones do', () => {
    const goal = (days: IsoDate) => goalOf('1000', { targetDate: days });
    const late = outlook(goal('2027-06-27'), '0', ['0', '166.50']);
    expect([ahead(late).state, `${ahead(late).needed}`, `${underway(late).monthly}`]).toEqual([
      'late',
      '167',
      '166',
    ]);
    const onTime = outlook(goal('2027-06-27'), '0', ['0', '166.80']);
    expect([ahead(onTime).state, `${ahead(onTime).needed}`, `${underway(onTime).monthly}`]).toEqual(
      ['onTime', '167', '167'],
    );
  });

  it('rounds what is needed up at the scale of a coin, where a whole one is a fortune', () => {
    const btc = { ...goalOf('1'), target: Money.of('1', c('BTC')), targetDate: '2027-03-27' };
    const o = goalOutlook(btc, goalProgress(btc, [], table), 0, null, TODAY);
    expect(ahead(o).needed.toString()).toBe('0.33333334');
  });
});

describe('goalOutlook properties', () => {
  const day = fc.integer({ min: 0, max: 9000 });
  const from = (n: number): IsoDate =>
    new Date(Date.UTC(2024, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
  const cents = fc.integer({ min: 1, max: 100_000_00 });

  /* Real counting: a busy runner takes most of the usual five seconds for it. */
  it('is on time exactly when the forecast is no later than the day asked for', () => {
    fc.assert(
      fc.property(
        day,
        day,
        cents,
        cents,
        fc.integer({ min: 1, max: 5 }),
        (start, span, left, grown, steps) => {
          const today = from(start);
          const goal = goalOf(new Decimal(left).div(100).toFixed(), {
            targetDate: from(start + span),
          });
          const totals = [...Array<string>(steps).fill('0'), new Decimal(grown).div(100).toFixed()];
          const o = goalOutlook(
            goal,
            goalProgress(goal, [], table),
            1,
            goalPace(closed(...totals)),
            today,
          );
          const { forecast, monthly } = underway(o);
          const d = ahead(o);
          if (forecast.kind === 'date') {
            expect(forecast.on > today).toBe(true);
            expect(d.state).toBe(forecast.on <= goal.targetDate! ? 'onTime' : 'late');
          } else expect(d.state).toBe('late');
          /* What is shown says the same as the verdict. */
          if (!d.lastMonth) expect(d.state === 'onTime').toBe(monthly!.amount.gte(d.needed.amount));
        },
      ),
      { numRuns: 1000 },
    );
  }, 30_000);

  it('needs no less than gets there and no more than a unit over', () => {
    fc.assert(
      fc.property(day, fc.integer({ min: 32, max: 9000 }), cents, (start, span, left) => {
        const today = from(start);
        const target = from(start + span);
        const goal = goalOf(new Decimal(left).div(100).toFixed(), { targetDate: target });
        const needed = ahead(
          goalOutlook(goal, goalProgress(goal, [], table), 0, null, today),
        ).needed;
        /* Counted another way: whole months by stepping, the rest as a share of the next one. */
        let whole = 0;
        while (addMonthsToDay(today, whole + 1) <= target) whole += 1;
        const at = addMonthsToDay(today, whole);
        const share = daysBetween(at, target) / daysBetween(at, addMonthsToDay(today, whole + 1));
        const saved = (monthly: number) => monthly * (whole + share);
        expect(saved(needed.amount.toNumber())).toBeGreaterThanOrEqual(left / 100 - 1e-6);
        expect(saved(needed.amount.toNumber() - 1)).toBeLessThan(left / 100 + 1e-6);
      }),
    );
  });
});

describe('months of a day', () => {
  it('keeps the day where the month has it', () => {
    expect(addMonthsToDay('2026-12-27', 14)).toBe('2028-02-27');
    expect(addMonthsToDay('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsToDay('2026-01-31', 2)).toBe('2026-03-31');
  });
  it('counts whole months and the days of the next one', () => {
    expect(monthsUntil('2026-12-27', '2028-06-01')).toEqual({ whole: 17, days: 5, of: 31 });
    expect(monthsUntil('2026-01-31', '2026-02-28')).toEqual({ whole: 1, days: 0, of: 31 });
    expect(monthsUntil('2026-12-27', '2026-12-27')).toEqual({ whole: 0, days: 0, of: 31 });
  });
});
