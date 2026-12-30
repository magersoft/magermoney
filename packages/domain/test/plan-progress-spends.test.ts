import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  Decimal,
  Money,
  planProgress,
  type PlanProgressInput,
  type PlanWithFact,
  type SpendOnAccount,
} from '../src/index.js';
import {
  USD,
  account,
  asset,
  budget,
  closed,
  expense,
  inflow,
  m,
  source,
  tableOf,
} from './support/plan.js';
import { SpentAccount } from './support/spent-account.js';

/**
 * F0…F8 of docs/design/budget-spending.md. The month is closed on 12 December with
 * 2000 on the card and 300 on another Account; the rent of 640 is due on the 15th,
 * the Budgets are 960, today is the 30th.
 */
const day = (n: number) => `2026-12-${n}`;
const noon = (n: number) => `${day(n)}T12:00:00.000Z`;
const CLOSE = { takenOn: day(12), takenAt: `${day(12)}T09:00:00.000Z` };
const RENT = expense('rent', m('640'));

interface Scene {
  /** What the card held at the close, and holds now. */
  close?: string;
  card: string;
  /** The days the two balances were written on: the other Account, then the card. */
  days: readonly [number, number];
  spends?: readonly SpendOnAccount[] | undefined;
}
const scene = ({ close = '2000', card, days, spends }: Scene): PlanProgressInput => ({
  snapshots: [closed({ old: m('300'), card: m(close) }, CLOSE)],
  accounts: [
    account('old', m('300'), { updatedOn: day(days[0]) }),
    account('card', m(card), { updatedOn: day(days[1]) }),
  ],
  transfers: [],
  inflows: [],
  sources: [],
  assets: [],
  expenses: [RENT],
  budgets: [budget('food', m('960'))],
  table: tableOf(),
  display: USD,
  today: day(30),
  oldAfter: 30,
  spends,
});
const factOf = (input: PlanProgressInput): PlanWithFact => {
  const p = planProgress(input);
  if (p.kind !== 'fact') throw new Error(JSON.stringify(p));
  return p;
};
const shown = (p: PlanWithFact) => ({
  gone: `${p.outflows}`,
  ahead: `${p.ahead}`,
  free: `${p.free}`,
});
const spend = (amount: string, on: number, over: Partial<SpendOnAccount> = {}): SpendOnAccount => ({
  accountId: 'card',
  accountAmount: m(amount),
  spentOn: day(on),
  knownAt: noon(on),
  ...over,
});

describe.each([
  { name: 'balances of the 14th and the 20th: `chargesBetween`', days: [14, 20] as const },
  { name: 'both balances of the 20th: `unpaid`', days: [20, 20] as const },
])('free with recorded Spends, $name', ({ days }) => {
  const at = (over: Omit<Scene, 'days'>) => shown(factOf(scene({ days, ...over })));

  it('F0: before any Spend the rent is ahead', () => {
    expect(at({ card: '2000', spends: [] })).toEqual({ gone: '0', ahead: '640', free: '960' });
  });

  it('F1: Spends of 640 are no evidence that the rent has gone', () => {
    const right = { gone: '640', ahead: '640', free: '320' };
    expect(at({ card: '1360', spends: [spend('640', 21)] })).toEqual(right);
    expect(at({ card: '1360', spends: [spend('600', 21), spend('40', 20)] })).toEqual(right);
    // As before the correction, and what an app that knows of no Spends still says.
    expect(at({ card: '1360' })).toEqual({ gone: '640', ahead: '0', free: '960' });
  });

  it('F2: the rent that has gone «not from Budgets» is not asked for again', () => {
    expect(at({ card: '1360', spends: [] })).toEqual({ gone: '640', ahead: '0', free: '960' });
  });

  it('F3: a rent recorded as a quick Spend stays ahead, knowingly', () => {
    expect(at({ card: '1360', spends: [spend('640', 21)] }).free).toBe('320');
  });

  /** From the Spends and the balances by hand to «free», step by step. */
  const walk = (act: (card: SpentAccount) => SpentAccount) => {
    const card = act(new SpentAccount('card', m('2000'), day(days[1])));
    const input = scene({ days, card: `${card.balance}`, spends: card.spends });
    const accounts = input.accounts.map((a) =>
      a.id === 'card' ? { ...a, updatedOn: card.updatedOn } : a,
    );
    return { card: `${card.balance}`, ...shown(factOf({ ...input, accounts })) };
  };
  const first = (card: SpentAccount) => card.spend('first', m('100'), day(21));
  const second = (card: SpentAccount) => card.spend('second', m('10'), day(21));
  const corrected = (card: SpentAccount) => card.correct('first', m('740'), day(22));

  it.each([
    ['no balance by hand', (c: SpentAccount) => corrected(second(first(c)))],
    [
      'a right balance between the two',
      (c: SpentAccount) => corrected(second(first(c).write(m('1260'), day(21)))),
    ],
    [
      'a right balance after both',
      (c: SpentAccount) => corrected(second(first(c)).write(m('1250'), day(21))),
    ],
  ])('F4: 100 corrected to 740 and another 10, with %s', (_, act) => {
    expect(walk(act)).toEqual({ card: '1250', gone: '750', ahead: '640', free: '210' });
  });

  it('F4а: the old 1 890 confirmed by hand stands, and the rent is still ahead', () => {
    const stale = walk((c) => corrected(second(first(c)).write(m('1890'), day(21))));
    expect(stale).toEqual({ card: '1890', gone: '110', ahead: '640', free: '850' });
  });

  it('F5: a purchase of before the close, recorded after it, is money of this period', () => {
    const late = spend('640', 11, { knownAt: noon(14) });
    expect(at({ card: '1360', spends: [late] })).toEqual({
      gone: '640',
      ahead: '640',
      free: '320',
    });
  });

  it('F6: so is one recorded before the close and corrected after it', () => {
    const fixed = spend('740', 11, { knownAt: noon(21) });
    expect(at({ close: '1900', card: '1260', spends: [fixed] })).toEqual({
      gone: '640',
      ahead: '640',
      free: '320',
    });
  });

  it('F7: a Spend corrected after the close is known whole, and errs on the safe side', () => {
    const fixed = spend('650', 11, { knownAt: noon(21) });
    expect(at({ card: '1350', spends: [fixed] })).toEqual({
      gone: '650',
      ahead: '640',
      free: '310',
    });
  });

  it('leaves out what was known at the close: its balances have it already', () => {
    const paid = { gone: '640', ahead: '0', free: '960' };
    expect(at({ card: '1360', spends: [spend('640', 11)] })).toEqual(paid);
    const atThatMoment = spend('640', 12, { knownAt: CLOSE.takenAt });
    expect(at({ card: '1360', spends: [atThatMoment] })).toEqual(paid);
    for (const part of ['.001Z', '.000001Z']) {
      const later = spend('640', 12, { knownAt: `${day(12)}T09:00:00${part}` });
      expect(at({ card: '1360', spends: [later] }).free).toBe('320');
    }
  });

  it('prices a Spend by the rates of today, as it does what has gone', () => {
    const input = scene({ days, card: '2000' });
    const p = factOf({
      ...input,
      snapshots: [closed({ old: m('300'), card: m('2000', 'EUR') }, CLOSE)],
      accounts: [
        input.accounts[0]!,
        account('card', m('1488', 'EUR'), { updatedOn: day(days[1]) }),
      ],
      spends: [spend('512', 21, { accountAmount: m('512', 'EUR') })],
    });
    expect(shown(p)).toEqual({ gone: '640', ahead: '640', free: '320' });
  });
});

/*
 * `unpaid` puts back whatever `chargesBetween` takes for gone by mistake, so «free»
 * is right either way. What would be wrong is the pace: a rent that has not gone
 * would count as planned and hide that more is spent than the plan has.
 */
describe('a rent dated between the balances of the 14th and the 20th', () => {
  const at = (over: Omit<Scene, 'days'>) => {
    const p = factOf(scene({ days: [14, 20], ...over }));
    return { expected: `${p.expected.round()}`, status: p.status, uneven: p.uneven };
  };
  /* Two days of the 960, and the rent only once it has gone. */
  const [plain, withRent] = ['61.94', '701.94'];

  it('is on plan once it has gone, and not for a Spend of the same sum', () => {
    expect(at({ card: '1360', spends: [] })).toMatchObject({ expected: withRent, status: 'ok' });
    // As before any Spend: the rent is ahead, and the older balance is asked about.
    const ahead = { expected: plain, uneven: ['old'] };
    expect(at({ card: '2000', spends: [] })).toEqual({ ...ahead, status: 'ok' });
    expect(at({ card: '1360', spends: [spend('640', 21)] })).toEqual({ ...ahead, status: 'ok' });
    // F5, F6 and F7: the day of the Spend is of before, so the pace has all of it.
    const near = { ...ahead, status: 'near' };
    const [f5, fixed] = [noon(14), noon(21)];
    expect(at({ card: '1360', spends: [spend('640', 11, { knownAt: f5 })] })).toEqual(near);
    expect(
      at({ close: '1900', card: '1260', spends: [spend('740', 11, { knownAt: fixed })] }),
    ).toEqual(near);
    expect(at({ card: '1350', spends: [spend('650', 11, { knownAt: fixed })] })).toEqual(near);
  });

  it('has gone where a Spend leaves enough unexplained, to the cent', () => {
    expect(at({ card: '1260', spends: [spend('100', 14)] }).expected).toBe(withRent);
    expect(at({ card: '1260.01', spends: [spend('100', 14)] }).expected).toBe(plain);
  });
});

describe('what a Spend proves on another Account', () => {
  it('takes nothing for the rent while more is recorded on one Account than it lacks', () => {
    /* 640 went from the savings to the card unrecorded and was spent there: no rent was paid. */
    const input = scene({ days: [14, 20], card: '2000', spends: [spend('640', 21)] });
    const p = factOf({
      ...input,
      snapshots: [closed({ old: m('300'), card: m('2000'), other: m('700') }, CLOSE)],
      accounts: [...input.accounts, account('other', m('60'), { updatedOn: day(20) })],
    });
    expect(shown(p)).toEqual({ gone: '640', ahead: '640', free: '320' });
    expect(`${p.expected.round()}`).toBe('61.94');
  });

  it('leaves the lack of an Account to the charge, whatever is spent from another', () => {
    /* The rent went from the card. The 100 went from the other one, and only that is explained. */
    const input = scene({ days: [14, 20], card: '1360' });
    const p = factOf({
      ...input,
      accounts: [
        account('old', m('200'), { updatedOn: day(14) }),
        account('card', m('1360'), { updatedOn: day(20) }),
      ],
      spends: [spend('100', 13, { accountId: 'old' })],
    });
    expect(shown(p)).toEqual({ gone: '740', ahead: '0', free: '860' });
    expect(`${p.expected.round()}`).toBe('701.94');
  });
});

describe('the pace with recorded Spends (F8)', () => {
  /* No rent and 2712.5 of Budgets: 700 by the 20th, and 690 has gone. */
  const pace = (card: string, spends?: readonly SpendOnAccount[], days = [20, 20] as const) => {
    const input = scene({ days, card, spends });
    const p = factOf({ ...input, expenses: [], budgets: [budget('food', m('2712.5'))] });
    return { gone: `${p.outflows}`, paced: `${p.paced}`, free: `${p.free}`, status: p.status };
  };
  const twelves = Array.from({ length: 10 }, (_, i) => spend('12', 21 + (i % 9)));

  it('starts at 690 of the 700 planned by the 20th', () => {
    expect(pace('1310', [])).toEqual({ gone: '690', paced: '690', free: '1610', status: 'ok' });
  });

  it('does not set ten Spends of 12 after the 20th against the plan of the 20th', () => {
    expect(pace('1190', twelves)).toEqual({
      gone: '810',
      paced: '690',
      free: '1490',
      status: 'ok',
    });
    expect(pace('1190')).toMatchObject({ paced: '810', status: 'near' });
  });

  it('counts one of 120 on the 20th itself, whenever it was recorded', () => {
    for (const knownAt of [noon(20), noon(25)])
      expect(pace('1190', [spend('120', 20, { knownAt })])).toEqual({
        gone: '810',
        paced: '810',
        free: '1490',
        status: 'near',
      });
  });

  it('goes by the day of the close where the balances are older than that', () => {
    const later = spend('30', 13);
    const input = scene({ days: [10, 11], card: '1970', spends: [later] });
    const p = factOf({ ...input, expenses: [], budgets: [budget('food', m('2712.5'))] });
    expect(p).toMatchObject({ asOf: day(10), expectedOn: day(12), status: 'ok' });
    expect([p.outflows, p.expected, p.paced].map(String)).toEqual(['30', '0', '0']);
  });

  it('is never less than nothing: more may be recorded than the balances lack', () => {
    expect(pace('2000', [spend('640', 21)])).toMatchObject({ gone: '0', paced: '0', status: 'ok' });
  });

  it('is told to the cent, like what has gone: a third of one is not «more than planned»', () => {
    const third = m('100').multiply(new Decimal(1).div(3));
    const later = spend('0', 21, { accountAmount: third });
    // 700.004 has gone and 0.0037 of it since: 700 of the 700 planned.
    const near = pace(`${m('1300').subtract(third)._unsafeUnwrap()}`, [later]);
    expect(near).toMatchObject({ paced: '700', status: 'ok' });
  });
});

/*
 * € 1 is $1.25, so a purchase in euros may come to half a cent. What has gone is shown
 * rounded, and a Spend taken off that sum instead of the exact one left a cent over.
 */
describe('a Spend that comes to half a cent', () => {
  const euros = (cents: number) => m(new Decimal(cents).div(100).toFixed(), 'EUR');
  /** 5000 euros at the close less one purchase, which is recorded, and dollars beside them. */
  const at = (cents: number, over: { usd: string; on: number }) => {
    const input = scene({ days: [20, 20], card: '0' });
    return {
      ...input,
      snapshots: [closed({ old: m('4300'), card: euros(500_000) }, CLOSE)],
      accounts: [
        account('old', m(over.usd), { updatedOn: day(20) }),
        account('card', euros(500_000 - cents), { updatedOn: day(20) }),
      ],
      spends: [spend('0', over.on, { accountAmount: euros(cents) })],
    };
  };

  it('pays not a cent of the rent: the plan is exceeded by one, and is not kept', () => {
    const p = factOf({
      ...at(51_202, { usd: '4300', on: 14 }),
      budgets: [budget('food', m('640.02'))],
    });
    expect(shown(p)).toEqual({ gone: '640.03', ahead: '640', free: '-0.01' });
    expect(p.status).toBe('over');
  });

  it('adds not a cent to the pace: 700 of the 700 planned', () => {
    const p = factOf({
      ...at(1_202, { usd: '3600', on: 21 }),
      expenses: [],
      budgets: [budget('food', m('2712.5'))],
    });
    expect([p.outflows, p.expected, p.paced].map(String)).toEqual(['715.03', '700', '700']);
    expect(p.status).toBe('ok');
  });

  it('does neither for any price from 10.00 to 10.99', () => {
    for (let cents = 1_000; cents < 1_100; cents += 1) {
      const rent = factOf(at(cents, { usd: '4300', on: 14 }));
      expect([cents, `${rent.ahead}`]).toEqual([cents, '640']);
      const pace = factOf({
        ...at(cents, { usd: '3600', on: 21 }),
        expenses: [],
        budgets: [budget('food', m('2712.5'))],
      });
      expect([cents, `${pace.paced}`, pace.status]).toEqual([cents, '700', 'ok']);
    }
  });
});

describe('Spends nobody can place', () => {
  it('has no fact where the close does not say its moment and a Spend may be from before it', () => {
    const untold = { ...CLOSE, takenAt: undefined };
    const why = (on: number) => {
      const p = planProgress({
        ...scene({ days: [20, 20], card: '1360', spends: [spend('640', on)] }),
        snapshots: [closed({ old: m('300'), card: m('2000') }, untold)],
      });
      return p.kind === 'plan' ? p.why : p.kind === 'fact' && `${p.free}`;
    };
    expect(why(11)).toEqual({ code: 'no-order' });
    expect(why(12)).toEqual({ code: 'no-order' });
    // One dated after the close was learnt of after it, for no day is ahead of today.
    expect(why(13)).toBe('320');
  });

  it('names the currency of a Spend that has no rate', () => {
    const p = planProgress(
      scene({
        days: [20, 20],
        card: '2000',
        spends: [spend('10', 21, { accountAmount: m('10', 'GEL') })],
      }),
    );
    expect(p).toMatchObject({ kind: 'plan', why: { code: 'no-rate', currencies: ['GEL'] } });
  });
});

describe('planProgress properties with Spends', () => {
  const cents = (max: number) =>
    fc.integer({ min: 0, max }).map((n) => Money.of(new Decimal(n).div(100), USD));
  const dayOf = (min: number, max: number) => fc.integer({ min, max });
  const world = fc
    .record({
      was: fc.tuple(cents(500_000), cents(500_000)),
      now: fc.tuple(cents(500_000), cents(500_000)),
      days: fc.tuple(dayOf(10, 30), dayOf(10, 30)),
      charges: fc.array(fc.tuple(cents(100_000), dayOf(1, 28)), { maxLength: 4 }),
      limit: cents(200_000),
      spends: fc.array(
        fc.record({
          accountId: fc.constantFrom('old', 'card'),
          accountAmount: cents(100_000),
          spentOn: dayOf(10, 30).map(day),
          knownAt: dayOf(10, 30).map(noon),
        }),
        { maxLength: 6 },
      ),
    })
    .map((w): PlanProgressInput & { spends: SpendOnAccount[] } => ({
      ...scene({ days: w.days, card: '0' }),
      snapshots: [closed({ old: w.was[0], card: w.was[1] }, CLOSE)],
      accounts: [
        account('old', w.now[0], { updatedOn: day(w.days[0]) }),
        account('card', w.now[1], { updatedOn: day(w.days[1]) }),
      ],
      expenses: w.charges.map(([amount, billingDay], i) =>
        expense(`e${i}`, amount, { billingDay }),
      ),
      budgets: [budget('food', w.limit)],
      spends: w.spends,
    }));

  it('gives the same answer for no Spends as for none known, and for ones of before the close', () => {
    fc.assert(
      fc.property(world, (input) => {
        const without = JSON.stringify(planProgress({ ...input, spends: undefined }));
        const old = input.spends.map((s) => ({ ...s, knownAt: noon(10) }));
        expect(JSON.stringify(planProgress({ ...input, spends: [] }))).toBe(without);
        expect(JSON.stringify(planProgress({ ...input, spends: old }))).toBe(without);
      }),
    );
  });

  it('never calls a charge gone for money whose every reason is known', () => {
    let facts = 0;
    fc.assert(
      fc.property(world, (input) => {
        const lost = (id: string, i: number) =>
          input.snapshots[0]!.kind === 'closed'
            ? input.snapshots[0]!.balances[i]!.amount.subtract(
                input.accounts.find((a) => a.id === id)!.balance,
              )._unsafeUnwrap()
            : Money.zero(USD);
        const spends = ['old', 'card'].flatMap((id, i) => {
          const amount = lost(id, i);
          return amount.isNegative() || amount.isZero()
            ? []
            : [spend('0', 20, { accountId: id, accountAmount: amount })];
        });
        const p = planProgress({ ...input, spends });
        if (p.kind !== 'fact') return;
        facts += 1;
        const charges = input.expenses.reduce(
          (sum, e) => sum.plus(e.amount.amount),
          new Decimal(0),
        );
        expect(p.ahead.amount.eq(charges)).toBe(true);
      }),
      { numRuns: 500 },
    );
    expect(facts).toBeGreaterThan(50);
  });

  it('only ever makes «free» smaller where the balances are of one day, and tells one pace', () => {
    let facts = 0;
    fc.assert(
      fc.property(world, (input) => {
        const accounts = input.accounts.map((a) => ({
          ...a,
          updatedOn: input.accounts[0]!.updatedOn,
        }));
        const p = planProgress({ ...input, accounts });
        const without = planProgress({ ...input, accounts, spends: undefined });
        if (p.kind !== 'fact' || without.kind !== 'fact') return;
        facts += 1;
        expect(p.outflows.amount.eq(without.outflows.amount)).toBe(true);
        expect(p.free.amount.lte(without.free.amount)).toBe(true);
        expect(p.paced.isNegative()).toBe(false);
        expect(p.paced.amount.lte(p.outflows.amount)).toBe(true);
        if (p.status !== 'over')
          expect(p.status === 'near').toBe(p.paced.amount.gt(p.expected.round().amount));
      }),
      { numRuns: 500 },
    );
    expect(facts).toBeGreaterThan(50);
  });
});

describe('Spends beside the other records', () => {
  it('keeps the price of an Asset and the Inflows where they were', () => {
    const input = scene({ days: [20, 20], card: '1360', spends: [spend('640', 20)] });
    const p = factOf({
      ...input,
      accounts: [input.accounts[0]!, account('card', m('1760'), { updatedOn: day(20) })],
      inflows: [inflow('pay', m('1000'), day(16), { createdAt: noon(16) })],
      sources: [source({ payDays: [16], grossAmount: m('1000') })],
      assets: [asset({ acquiredOn: day(18), purchasePrice: m('600') })],
    });
    expect(shown(p)).toEqual({ gone: '640', ahead: '640', free: '320' });
  });
});
