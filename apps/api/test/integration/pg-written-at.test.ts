import { describe, expect, it } from 'vitest';
import { SystemClock } from '@magermoney/domain';
import { pgRepos } from '../../src/shared/db/pg-unit-of-work.js';
import { createTransfer } from '../../src/modules/transfers/application/create-transfer.js';
import { failures, made, newAccount, newPerson, send, times, whileOpen } from './at-once.js';
import { deps, sql } from './helpers.js';

const MINUTE = 60_000;
const balanceOf = async (uid: string, id: string) =>
  (await made<{ id: string; balance: string }[]>(uid, 'GET', '/accounts')).find((a) => a.id === id)!
    .balance;

/** A balance typed before a Transfer and sent beside it, over the locks of the database (TASK-183). */
describe('a balance that waited for a connection, in the database', () => {
  const late = (id: string, ago = MINUTE) => ({
    what: 'balance',
    method: 'POST' as const,
    path: `/accounts/${id}/balances`,
    body: { amount: '300', written: { ago } },
  });

  it('sees the Transfer it had to wait for, and is not written over it', async () => {
    const uid = await newPerson('t183');
    const [west, east] = [
      await newAccount(uid, 'West', '500'),
      await newAccount(uid, 'East', '900'),
    ];
    const answer = await whileOpen(async (tx, meet) => {
      const repos = pgRepos(tx);
      const moved = await createTransfer({
        ...deps,
        clock: new SystemClock(),
        repos,
        uow: (run) => run(repos),
      })(uid, { fromAccountId: west.id, toAccountId: east.id, amountSent: '50' });
      expect(moved.isOk()).toBe(true);
      const sent = send(uid, late(east.id));
      await meet(sent);
      return { sent };
    });
    expect(await answer.sent).toMatchObject({
      status: 409,
      json: {
        code: 'balance_moved',
        moved: [{ accountId: east.id, balance: '950', together: '350' }],
      },
    });
    expect(await balanceOf(uid, east.id)).toBe('950');
  });

  it('never leaves the money of the Transfer out, whichever of the two is first', async () => {
    const uid = await newPerson('t183');
    const ends = await Promise.all(
      times(12, async (i) => {
        const [west, east] = [
          await newAccount(uid, `West ${i}`, '500'),
          await newAccount(uid, `East ${i}`, '900'),
        ];
        const body = { fromAccountId: west.id, toAccountId: east.id, amountSent: '50' };
        const transfer = { what: 'transfer', method: 'POST' as const, path: '/transfers', body };
        const calls = i % 2 ? [late(east.id), transfer] : [transfer, late(east.id)];
        const answers = await Promise.all(calls.map((call) => send(uid, call)));
        expect(failures(answers)).toEqual([]);
        const balance = answers.find((a) => a.what === 'balance')!;
        return [balance.status, await balanceOf(uid, east.id)].join(' ');
      }),
    );
    for (const end of ends) expect(['201 350', '409 950']).toContain(end);
  });

  it('dates an Inflow by the press, and names the closed month it is of', async () => {
    const uid = await newPerson('t183');
    const source = await made(uid, 'POST', '/income-sources', {
      name: 'Wages',
      grossAmount: '1000',
      currency: 'USD',
      activeFrom: '2026-01-01',
    });
    await newAccount(uid, 'East');
    const now = new Date();
    const back = (months: number) =>
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1)).toISOString();
    await pgRepos(sql).snapshots.insertLegacy(uid, [
      { month: back(2).slice(0, 7), takenOn: null, comment: null, totals: [] },
    ]);
    const closed = await made<{ takenAt: string; takenOn: string }>(uid, 'POST', '/snapshots', {
      month: back(1).slice(0, 7),
    });
    const inflow = (ago: number) =>
      made<{ createdAt: string; closedMonth: string | null }>(uid, 'POST', '/inflows', {
        incomeSourceId: source.id,
        amount: '200',
        receivedOn: closed.takenOn,
        written: { ago },
      });
    const frozen = () => sql`
      select s.*, (select jsonb_agg(b order by b.account_id) from snapshot_balances b
        where b.snapshot_id = s.id) as balances
      from snapshots s where s.user_id = ${uid} order by s.month`;
    const asClosed = await frozen();
    const before = await inflow(MINUTE);
    expect(before.createdAt < closed.takenAt).toBe(true);
    expect(before.closedMonth).toBe(back(1).slice(0, 7));
    const after = await inflow(0);
    expect(after.createdAt > closed.takenAt).toBe(true);
    expect(after.closedMonth).toBeNull();
    // Its result is worked out from the Inflows; what was frozen at the close stays.
    expect(await frozen()).toEqual(asClosed);
  });
});
