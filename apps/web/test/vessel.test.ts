import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Money,
  type PlanWithFact,
  type PlanWithoutFact,
} from '@magermoney/domain';
import { vesselView, type VesselPlan } from '../src/modules/dashboard/application/vessel.js';

const USD = CurrencyRegistry.sample().get('USD')._unsafeUnwrap();
const m = (amount: string) => Money.of(amount, USD);
const period = { from: '2026-12-11', to: '2027-01-10', days: 31 };
const TODAY = '2026-12-28';

const fact = (over: Partial<PlanWithFact> = {}): PlanWithFact => ({
  kind: 'fact',
  period,
  asOf: TODAY,
  closable: null,
  plan: m('1000'),
  usual: m('1000'),
  uneven: [],
  dueToday: false,
  payToday: [],
  payEarly: [],
  payDue: false,
  yearlyDue: m('0'),
  outflows: m('400'),
  ahead: m('150'),
  reserve: m('50'),
  left: m('400'),
  room: m('900'),
  free: m('400'),
  until: period.to,
  perDay: m('30'),
  expected: m('450'),
  expectedOn: TODAY,
  status: 'ok',
  cash: 'enough',
  ...over,
});
const plan = (code: VesselPlan['why']['code'] = 'no-close', over: Partial<PlanWithoutFact> = {}) =>
  ({
    kind: 'plan',
    why: { code, accounts: [], sources: [], assets: [], inflows: [], currencies: [] },
    closable: null,
    upcoming: null,
    plan: m('1000'),
    charges: m('400'),
    free: m('600'),
    unconvertible: [],
    ...over,
  }) as unknown as VesselPlan;
const view = (progress: PlanWithFact | VesselPlan, hidden = false) =>
  vesselView({ progress, period, yearlyDue: false, today: TODAY, hidden });
const labels = (v: ReturnType<typeof view>) =>
  Object.fromEntries(v.labels.map((l) => [l.id, [l.at, l.amount?.toString() ?? null]]));

describe('the vessel with a fact', () => {
  it('stands as high as what is left of the plan, on the charges still ahead', () => {
    const v = view(fact());
    expect(v).toMatchObject({
      state: 'ok',
      headline: 'free',
      level: 0.6,
      charges: 0.2,
      gap: false,
    });
    expect(v.amount.toString()).toBe('400');
    expect(v.period).toMatchObject({ days: 31, passed: 18 });
    expect(v.pace).toMatchObject({ kind: 'less' });
    expect(labels(v)).toEqual({
      plan: [1, '1000'],
      gone: [0.8, '400'],
      today: [0.55, null],
      free: [0.4, '400'],
      charges: [0.1, '200'],
    });
  });

  it('says more has gone than the plan had by now', () => {
    const v = view(fact({ status: 'near', outflows: m('470'), left: m('330'), free: m('330') }));
    expect(v.state).toBe('near');
    expect(v.pace).toMatchObject({ kind: 'more' });
    expect(view(fact({ expected: m('400') })).pace).toEqual({ kind: 'even' });
  });

  it('hatches the gap when the charges ahead stand higher than what is left', () => {
    const v = view(
      fact({ status: 'over', outflows: m('900'), left: m('-100'), free: m('-100'), perDay: null }),
    );
    expect(v).toMatchObject({ state: 'over', headline: 'missing', gap: true, charges: 0.2 });
    expect(v.level).toBeCloseTo(0.1);
    expect(v.amount.toString()).toBe('100');
    /* The headline has said it, in the largest letters on the screen. */
    expect(Object.keys(labels(v))).toEqual(['plan', 'gone', 'today', 'charges']);
  });

  it('names the smaller of two sums and why, when the money is less than the plan leaves', () => {
    const v = view(
      fact({ room: m('90'), free: m('90'), until: '2027-01-04', perDay: m('12'), cash: 'tight' }),
    );
    expect(v).toMatchObject({ state: 'tight', headline: 'free', until: '2027-01-04' });
    expect(v.amount.toString()).toBe('90');
    expect(v.pace).toEqual({ kind: 'cash' });
    expect(v.perDay?.toString()).toBe('12');
    /* The liquid is the smaller of the two as well: 90 over the 200 of charges. */
    expect(v.level).toBeCloseTo(0.29);
    expect(v.gap).toBe(false);
    /* What the plan still leaves stands over it, between the liquid and where the plan has it. */
    expect(labels(v).left).toEqual([expect.closeTo(0.445), '400']);
    expect(labels(v).gone).toEqual([0.8, '400']);
    /* And the liquid has a name and a sum of its own, the one of the headline. */
    expect(labels(v).free).toEqual([expect.closeTo(0.245), '90']);
  });

  it('gives a day its share under the figure, and none to a day that is alone', () => {
    expect(view(fact()).perDay?.toString()).toBe('30');
    /* On a tight pay day the money has to last until tonight: a share a day would argue with it. */
    const tight = { room: m('90'), free: m('90'), perDay: m('12'), cash: 'tight' as const };
    expect(view(fact({ ...tight, until: TODAY })).perDay).toBeNull();
    expect(view(fact({ ...tight, until: '2026-12-29' })).perDay?.toString()).toBe('12');
    /* Nor while the figure itself may hold a pay nobody has recorded. */
    expect(view(fact({ payToday: ['salary'] })).perDay).toBeNull();
  });

  it('says nothing for the pace while a pay may be missing from what has gone', () => {
    const early = { payEarly: [{ source: 'salary', on: '2026-12-25' }] };
    for (const over of [{ payDue: true }, { payToday: ['salary'] }, early]) {
      expect(view(fact(over)).pace).toBeNull();
      expect(view(fact({ ...over, expected: m('400') })).pace).toBeNull();
      /* What the pay does not take back stays: more has gone, and the money is short. */
      expect(view(fact({ ...over, expected: m('300') })).pace).toMatchObject({ kind: 'more' });
      expect(view(fact({ ...over, room: m('90'), free: m('90') })).pace).toEqual({ kind: 'cash' });
    }
    expect(view(fact()).pace).toMatchObject({ kind: 'less' });
    /* Nor is there a share a day, or a word that it is on plan: they stand on the same figure. */
    for (const over of [{ payDue: true }, { payToday: ['salary'] }, early])
      expect(view(fact(over))).toMatchObject({ perDay: null, pay: 'missing' });
    expect(view(fact(early))).toMatchObject(early);
    expect(view(fact()).pay).toBe('known');
  });

  it('says nothing it would take back while it is not seen whether pay came early', () => {
    const unseen = (over: Partial<PlanWithFact> = {}) =>
      vesselView({
        progress: fact(over),
        period,
        yearlyDue: false,
        payUnseen: true,
        today: TODAY,
        hidden: false,
      });
    expect(unseen()).toMatchObject({ pay: 'unseen', pace: null });
    expect(unseen({ expected: m('400') }).pace).toBeNull();
    expect(unseen({ expected: m('300') }).pace).toMatchObject({ kind: 'more' });
    /* The card keeps the place of the share a day; pay that is missing gives it away. */
    expect(unseen().perDay?.toString()).toBe('30');
    expect(unseen({ payDue: true })).toMatchObject({ pay: 'missing', perDay: null });
  });

  it('has no layer for nothing', () => {
    const v = view(fact({ outflows: m('800'), left: m('0'), free: m('0'), perDay: null }));
    expect(Object.keys(labels(v))).toEqual(['plan', 'gone', 'today', 'charges']);
  });

  it('dates the pace by the balances, once they are not from today', () => {
    expect(view(fact()).paceOn).toBeNull();
    expect(view(fact({ expectedOn: '2026-12-12' })).paceOn).toBe('2026-12-12');
  });

  it('passes on what is not settled today', () => {
    expect(view(fact())).toMatchObject({ payToday: [], dueToday: false });
    expect(view(fact({ payToday: ['salary'], dueToday: true }))).toMatchObject({
      payToday: ['salary'],
      dueToday: true,
    });
  });

  it('never draws the liquid of one sum under the figure of another', () => {
    for (const [left, room] of [
      ['400', '900'],
      ['400', '90'],
      ['400', '-60'],
      ['-100', '900'],
      ['-100', '-300'],
    ] as const) {
      const free = Number(room) < Number(left) ? room : left;
      const v = view(
        fact({ left: m(left), room: m(room), free: m(free), outflows: m(`${800 - Number(left)}`) }),
      );
      expect(v.level - v.charges, `${left} ${room}`).toBeCloseTo(
        Math.max(Number(free), -200) / 1000,
      );
      expect(v.gap).toBe(Number(free) < 0);
    }
  });

  it('calls a day that is going on today', () => {
    expect(view(fact({ until: TODAY })).untilToday).toBe(true);
    expect(view(fact()).untilToday).toBe(false);
  });

  it('says what the Plan screen has, where the plan here is another one', () => {
    const usual = (over: Partial<PlanWithFact>) => view(fact(over)).usual?.toString() ?? null;
    expect(usual({})).toBeNull();
    /* An expense added after its day; two charges in one period; a short month. */
    expect(usual({ usual: m('1400') })).toBe('1400');
    expect(usual({ usual: m('900') })).toBe('900');
    /* 120 a year: the line about the yearly payments has said it all. */
    expect(usual({ yearlyDue: m('120'), usual: m('890') })).toBeNull();
    expect(usual({ yearlyDue: m('120'), usual: m('1000') })).toBe('1000');
    /* Less than a cent is not told. */
    expect(usual({ usual: m('1000.004') })).toBeNull();
  });

  it('names the accounts whose balance a charge may stand in twice', () => {
    expect(view(fact({ uneven: ['a'] })).uneven).toEqual(['a']);
  });

  it('says it is the charges the money is short of', () => {
    const v = view(
      fact({ room: m('-60'), free: m('-60'), until: '2027-01-04', perDay: null, cash: 'short' }),
    );
    expect(v).toMatchObject({
      state: 'short',
      headline: 'unpaid',
      until: '2027-01-04',
      /* 140 for the 200 of charges. */
      gap: true,
    });
    expect(v.level).toBeCloseTo(0.14);
    expect(v.pace).toMatchObject({ kind: 'cash' });
    expect(v.amount.toString()).toBe('60');
  });

  it('is about the plan when the plan is short of more than the accounts are', () => {
    const v = view(
      fact({ status: 'over', left: m('-100'), free: m('-100'), room: m('-60'), cash: 'short' }),
    );
    expect(v).toMatchObject({ state: 'over', headline: 'missing', until: period.to });
  });

  it('is empty, and no less, when all of the plan and more has gone', () => {
    const v = view(
      fact({ status: 'over', outflows: m('4000'), left: m('-3200'), free: m('-3200') }),
    );
    expect(v.level).toBe(0);
  });

  it('has not begun on the day of the close', () => {
    expect(
      vesselView({
        progress: fact(),
        period,
        yearlyDue: false,
        today: '2026-12-10',
        hidden: false,
      }).period!.passed,
    ).toBe(0);
  });

  it('names the yearly payments inside the plan', () => {
    expect(view(fact()).yearly).toBeNull();
    expect(view(fact({ yearlyDue: m('120') })).yearly?.toString()).toBe('120');
  });
});

describe('the vessel with the plan alone', () => {
  it('is full, and says nothing of what has gone', () => {
    const v = view(plan());
    expect(v).toMatchObject({ state: 'plan', headline: 'planned', level: 1, today: null });
    expect(v.pace).toBeNull();
    expect(labels(v)).toEqual({
      plan: [1, '1000'],
      free: [0.7, '600'],
      charges: [0.2, '400'],
    });
  });

  it('has no layer for what is not in the plan', () => {
    const only = view(plan('no-close', { charges: m('0'), free: m('1000') }));
    expect(Object.keys(labels(only))).toEqual(['plan', 'free']);
    const none = view(plan('no-close', { plan: m('0'), charges: m('0'), free: m('0') }));
    expect(none).toMatchObject({ level: 0, charges: 0 });
  });
});

describe('the vessel with the amounts hidden', () => {
  /** Without the sums: under the mask nobody sees them, and every one reads the same. */
  const shape = (v: ReturnType<typeof view>) =>
    JSON.stringify({
      ...v,
      amount: null,
      perDay: v.perDay !== null,
      yearly: v.yearly !== null,
      labels: v.labels.map(({ id, at }) => [id, at]),
    });

  it.each<[string, PlanWithFact | VesselPlan]>([
    ['exceeded', fact({ status: 'over', left: m('-1'), free: m('-1'), perDay: null })],
    ['near its end', fact({ status: 'near' })],
    ['held back by the money', fact({ cash: 'tight', room: m('1'), until: '2027-01-02' })],
    ['short of the charges', fact({ cash: 'short', room: m('-1'), until: '2027-01-02' })],
    ['with more money than was written down', plan('more-money')],
    ['in doubt over the charges between two days', plan('mixed-days')],
    [
      'with an inflow too small to be the pay',
      plan('missing-inflow', {
        why: { code: 'missing-inflow', sources: ['salary'], inflows: ['bonus'] },
      }),
    ],
    ['that may hold the pay of today', fact({ payToday: ['salary'] })],
    [
      'that may hold pay that came early',
      fact({ payEarly: [{ source: 'salary', on: '2026-12-25' }] }),
    ],
    ['on a pay day', fact({ payDue: true })],
    ['in doubt over a charge of today', fact({ dueToday: true })],
    ['by older balances', fact({ expectedOn: '2026-12-12', asOf: '2026-12-12' })],
    ['with money in the archive', plan('archived-money')],
    ['with balances of different days', fact({ uneven: ['a'] })],
    ['unlike the one on the Plan screen', fact({ usual: m('1400') })],
    ['that is short today', fact({ cash: 'short', room: m('-1'), free: m('-1'), until: TODAY })],
  ])('is one picture, and a plan %s is not told from one that keeps', (_, progress) => {
    expect(shape(view(progress, true))).toBe(shape(view(fact(), true)));
  });

  it('keeps the line about a yearly payment, whichever reason is behind the picture', () => {
    const due = (progress: PlanWithFact | VesselPlan) =>
      vesselView({ progress, period, yearlyDue: true, today: TODAY, hidden: true });
    expect(due(fact()).yearly).not.toBeNull();
    expect(shape(due(plan('more-money')))).toBe(shape(due(fact())));
  });

  it('still says what no amount decides: that there is a plan and no fact', () => {
    expect(view(plan('old-balances'), true)).toMatchObject({ kind: 'plan', state: 'plan' });
    expect(view(plan('old-balances'), true).labels.map((l) => l.id)).not.toContain('gone');
    /* No Inflow at all is no amount either. */
    expect(view(plan('missing-inflow'), true)).toMatchObject({ kind: 'plan', state: 'plan' });
  });
});
