import { describe, expect, it } from 'vitest';
import { Decimal } from '@magermoney/domain';
import type { AccountDto, BalanceEntryDto } from '@magermoney/contracts';
import { recordBalance } from '../../src/modules/accounts/application/record-balance.js';
import { createInflow } from '../../src/modules/inflows/application/create-inflow.js';
import { createTransfer } from '../../src/modules/transfers/application/create-transfer.js';
import { pgRepos } from '../../src/shared/db/pg-unit-of-work.js';
import type { Repos } from '../../src/app.js';
import {
  atOnce,
  failures,
  made,
  newAccount,
  newPerson,
  send,
  times,
  whileOpen,
} from './at-once.js';
import { deps } from './helpers.js';

/**
 * Several writes of one account may carry the same moment: a person picks the minute, and
 * every inflow of a past day is put at the end of it. The one written last holds the
 * balance, whichever transaction began first (TASK-182).
 */
const MOMENT = '2026-06-01T12:00:00.000Z';
const DAY = '2026-06-01';

const accountOf = async (uid: string, id: string) =>
  (await made<AccountDto[]>(uid, 'GET', '/accounts')).find((a) => a.id === id)!;
const journalOf = (uid: string, id: string) =>
  made<BalanceEntryDto[]>(uid, 'GET', `/accounts/${id}/balances`);

async function person() {
  const uid = await newPerson('t182');
  const [from, to, other] = [
    await newAccount(uid, 'From'),
    await newAccount(uid, 'To', '0'),
    await newAccount(uid, 'Other', '0'),
  ];
  const source = await made(uid, 'POST', '/income-sources', {
    name: 'Work',
    grossAmount: '100',
    currency: 'USD',
  });
  return { uid, from: from.id, to: to.id, other: other.id, source: source.id };
}
type Person = Awaited<ReturnType<typeof person>>;
/** The use cases in a transaction that is open already. */
const inside = (repos: Repos): typeof deps => ({ ...deps, repos, uow: (fn) => fn(repos) });

/** Each takes the account from what it holds to what it holds and `by`. */
const WRITES = [
  {
    what: 'a transfer',
    by: '-10',
    run: (p: Person, repos: Repos) =>
      createTransfer(inside(repos))(p.uid, {
        fromAccountId: p.from,
        toAccountId: p.other,
        amountSent: '10',
        occurredAt: MOMENT,
      }),
  },
  {
    what: 'an inflow of a past day',
    by: '7',
    /* It is put at the end of its day. */
    at: `${DAY}T23:59:59.999Z`,
    run: (p: Person, repos: Repos) =>
      createInflow(inside(repos))(p.uid, {
        incomeSourceId: p.source,
        amount: '7',
        accountId: p.from,
        receivedOn: DAY,
      }),
  },
  {
    what: 'a balance',
    is: '555',
    run: (p: Person, repos: Repos) =>
      recordBalance(inside(repos))(p.uid, p.from, { amount: '555', recordedAt: MOMENT }),
  },
];

describe('writes of one moment', () => {
  it.each(WRITES)(
    '$what that began first and was written last holds the balance',
    async ({ run, by, is, at }) => {
      const p = await person();
      const written = await whileOpen(async (tx) => {
        // It has begun by now, and waits for nothing yet: the other one comes and goes.
        await made(p.uid, 'POST', '/transfers', {
          fromAccountId: p.from,
          toAccountId: p.to,
          amountSent: '20',
          occurredAt: at ?? MOMENT,
        });
        return run(p, pgRepos(tx));
      });
      expect(written.isOk()).toBe(true);

      const expected = is ?? new Decimal(1000).minus(20).plus(by).toFixed();
      const [newest, before] = await journalOf(p.uid, p.from);
      expect([newest!.amount, before!.amount]).toEqual([expected, '980']);
      expect(newest!.recordedAt).toBe(before!.recordedAt);
      expect((await accountOf(p.uid, p.from)).balance).toBe(expected);
    },
  );

  it.each([1, 2, 3])(
    'all count when they come at once, series %i',
    async () => {
      const p = await person();
      const answers = await atOnce(p.uid, [
        ...times(80, (i) => ({
          what: 'transfer',
          method: 'POST' as const,
          path: '/transfers',
          body: {
            fromAccountId: i % 4 ? p.from : p.to,
            toAccountId: i % 4 ? p.to : p.from,
            amountSent: String((i % 5) + 1),
            amountReceived: String((i % 5) + 1),
            occurredAt: `${DAY}T23:59:59.999Z`,
          },
        })),
        ...times(50, (i) => ({
          what: 'inflow',
          method: 'POST' as const,
          path: '/inflows',
          body: {
            incomeSourceId: p.source,
            amount: '3',
            accountId: i % 2 ? p.from : p.to,
            receivedOn: DAY,
          },
        })),
      ]);
      expect(failures(answers)).toEqual([]);
      const held = new Map([
        [p.from, new Decimal(1000)],
        [p.to, new Decimal(0)],
      ]);
      const move = (id: string, by: string | number) => held.set(id, held.get(id)!.plus(by));
      for (const { what, body, status } of answers) {
        if (status !== 201) continue;
        const b = body as Record<string, string>;
        if (what === 'inflow') move(b.accountId!, 3);
        else {
          move(b.fromAccountId!, `-${b.amountSent}`);
          move(b.toAccountId!, b.amountSent!);
        }
      }
      expect(answers.filter((a) => a.status === 201).length).toBeGreaterThan(100);
      for (const [id, amount] of held)
        expect((await accountOf(p.uid, id)).balance).toBe(amount.toFixed());
    },
    60_000,
  );
});

describe('the last entry given the moment of the one before it', () => {
  /** The newest by its moment, and then one written after it for an earlier moment. */
  async function overBackdated(write: (p: Person) => Promise<{ id: string }>) {
    const p = await person();
    const last = await write(p);
    for (const id of [p.from, p.to])
      await made(p.uid, 'POST', `/accounts/${id}/balances`, { amount: '1', recordedAt: MOMENT });
    return { p, last };
  }

  it('stays the last: a balance', async () => {
    const { p, last } = await overBackdated((p) =>
      made(p.uid, 'POST', `/accounts/${p.from}/balances`, {
        amount: '300',
        recordedAt: '2026-06-02T12:00:00.000Z',
      }),
    );
    await made(p.uid, 'PATCH', `/balances/${last.id}`, { recordedAt: MOMENT });
    expect((await journalOf(p.uid, p.from))[0]!.id).toBe(last.id);
    expect((await accountOf(p.uid, p.from)).balance).toBe('300');
    // So it can still be changed, and deleted.
    const again = await send(p.uid, {
      what: 'delete',
      method: 'DELETE',
      path: `/balances/${last.id}`,
    });
    expect(again.status).toBe(204);
    expect((await accountOf(p.uid, p.from)).balance).toBe('1');
  });

  it('stays the last: a transfer, on both accounts', async () => {
    const { p, last } = await overBackdated((p) =>
      made(p.uid, 'POST', '/transfers', {
        fromAccountId: p.from,
        toAccountId: p.to,
        amountSent: '100',
        occurredAt: '2026-06-02T12:00:00.000Z',
      }),
    );
    await made(p.uid, 'PATCH', `/transfers/${last.id}`, { occurredAt: MOMENT });
    expect((await accountOf(p.uid, p.from)).balance).toBe('900');
    expect((await accountOf(p.uid, p.to)).balance).toBe('100');
  });
});
