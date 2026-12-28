import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Decimal, Money, outflowsToDate, type Inflow, type OwnTransfer } from '../src/index.js';
import {
  AFTER,
  BEFORE,
  CLOSED_ON,
  TODAY,
  USD,
  account,
  c,
  closed,
  credited,
  inflow,
  tableOf,
} from './support/plan.js';

const CURRENCIES = ['USD', 'EUR', 'RUB', 'USD'] as const;
const cents = fc.integer({ min: 1, max: 5_000_000 }).map((n) => new Decimal(n).div(100));
const at = fc.integer({ min: 0, max: CURRENCIES.length - 1 });
/** Before the close or after it on its own day, or in the period. */
const when = fc.constantFrom(
  { on: CLOSED_ON, createdAt: BEFORE },
  { on: CLOSED_ON, createdAt: AFTER },
  { on: '2026-12-15', createdAt: '2026-12-15T09:00:00.000Z' },
  { on: '2026-12-15', createdAt: undefined },
);
const event = fc.oneof(
  fc.record({ kind: fc.constant('spend' as const), at, amount: cents, when }),
  fc.record({ kind: fc.constant('credit' as const), at, amount: cents, when }),
  fc.record({ kind: fc.constant('loose' as const), at, amount: cents, when }),
  fc.record({ kind: fc.constant('move' as const), at, to: at, amount: cents, got: cents, when }),
);
/** EUR and RUB in dollars, from a hundredth to a hundred. */
const rate = fc.integer({ min: 1, max: 10_000 }).map((n) => new Decimal(n).div(100).toFixed());

describe('outflowsToDate properties', () => {
  it('finds exactly what was spent, whatever else moved and whatever the rates do', () => {
    fc.assert(
      fc.property(
        fc.array(cents, { minLength: 4, maxLength: 4 }),
        fc.array(event, { maxLength: 12 }),
        rate,
        rate,
        (opening, events, eur, rub) => {
          const money = (i: number, amount: Decimal) => Money.of(amount, c(CURRENCIES[i]!));
          const now = opening.map((amount) => new Decimal(amount));
          let start: Decimal[] | null = null;
          const spent: Money[] = [];
          const inflows: Inflow[] = [];
          const transfers: OwnTransfer[] = [];
          const isBefore = (e: (typeof events)[number]) => e.when.createdAt === BEFORE;
          const ordered = [...events.filter(isBefore), ...events.filter((e) => !isBefore(e))];
          ordered.forEach((e, i) => {
            if (!isBefore(e)) start ??= [...now];
            const id = `i${i}`;
            const { on, createdAt } = e.when;
            if (e.kind === 'spend') {
              now[e.at] = now[e.at]!.minus(e.amount);
              if (start) spent.push(money(e.at, e.amount));
            } else if (e.kind === 'move') {
              if (e.at === e.to) return;
              const same = CURRENCIES[e.at] === CURRENCIES[e.to];
              const got = same ? Decimal.min(e.amount, e.got) : e.got;
              now[e.at] = now[e.at]!.minus(e.amount);
              now[e.to] = now[e.to]!.plus(got);
              if (same && start) spent.push(money(e.at, e.amount.minus(got)));
              transfers.push({
                fromAccountId: `a${e.at}`,
                toAccountId: `a${e.to}`,
                sent: money(e.at, e.amount),
                received: money(e.to, got),
                on,
                createdAt,
              });
            } else {
              now[e.at] = now[e.at]!.plus(e.amount);
              const amount = money(e.at, e.amount);
              inflows.push({
                ...(e.kind === 'credit'
                  ? credited(id, amount, on, `a${e.at}`)
                  : inflow(id, amount, on)),
                createdAt,
              });
            }
          });
          const table = tableOf(eur, rub);
          const found = outflowsToDate({
            previous: closed(
              Object.fromEntries((start ?? now).map((amount, i) => [`a${i}`, money(i, amount)])),
            ),
            accounts: now.map((amount, i) => account(`a${i}`, money(i, amount))),
            transfers,
            inflows,
            sources: [],
            assets: [],
            table,
            display: USD,
            today: TODAY,
          });
          const expected = spent.reduce(
            (sum, x) => sum.plus(table.convert(x, 'USD')._unsafeUnwrap().amount),
            new Decimal(0),
          );
          expect(found._unsafeUnwrap().amount.minus(expected).abs().toNumber()).toBeLessThan(
            0.0051,
          );
        },
      ),
      { numRuns: 300 },
    );
  });
});
