import { describe, expect, it } from 'vitest';
import { FixedClock } from '@magermoney/domain';
import { createInflow } from '../../src/modules/inflows/application/create-inflow.js';
import { createIncomeSource } from '../../src/modules/income-sources/application/create-income-source.js';
import { createTransfer } from '../../src/modules/transfers/application/create-transfer.js';
import { closeMonth } from '../../src/modules/snapshots/application/close.js';
import { retakeSnapshot } from '../../src/modules/snapshots/application/retake.js';
import { deps, newDbUser, salary, usd } from './helpers.js';

const NOW = new Date('2026-12-10T10:00:00.000Z');
const at = { ...deps, clock: new FixedClock(NOW) };
const { repos } = at;

describe('the order things were written in, in the database', () => {
  it('is told by a close, an Inflow, a Transfer and an Asset, in answers and in lists', async () => {
    const u = await newDbUser('t180');
    const opening = { amount: '1000', recordedAt: '2026-12-01T09:00:00.000Z' };
    const card = await repos.accounts.create(u, usd('Card'), opening);
    const other = await repos.accounts.create(u, usd('Other'));
    const source = (await createIncomeSource(at)(u, salary))._unsafeUnwrap();
    const write = async () => [
      (
        await createInflow(at)(u, { incomeSourceId: source.id, amount: '5', accountId: card.id })
      )._unsafeUnwrap(),
      (
        await createTransfer(at)(u, {
          fromAccountId: card.id,
          toAccountId: other.id,
          amountSent: '1',
        })
      )._unsafeUnwrap(),
      await repos.assets.insert(u, {
        name: 'Bike',
        icon: null,
        color: null,
        currency: 'USD',
        countsInTotal: false,
        acquiredOn: '2026-12-10',
        purchasePrice: '10',
      }),
    ];
    const before = await write();
    const closed = (await closeMonth(at)(u, { month: '2026-11' }))._unsafeUnwrap();
    const after = await write();
    const takenAt = closed.takenAt!;
    for (const x of before) expect(x.createdAt! < takenAt).toBe(true);
    for (const x of after) expect(x.createdAt! > takenAt).toBe(true);

    const listed = [
      ...(await repos.inflows.list(u, { limit: 10 })),
      ...(await repos.transfers.list(u, 10)),
      ...(await repos.assets.list(u)),
    ];
    expect(new Map(listed.map((x) => [x.id, x.createdAt]))).toEqual(
      new Map([...before, ...after].map((x) => [x.id, x.createdAt])),
    );
    expect((await repos.snapshots.list(u))[0]!.takenAt).toBe(takenAt);

    const again = (await retakeSnapshot(at)(u, closed.id, { comment: 'x' }))._unsafeUnwrap();
    for (const x of after) expect(x.createdAt! < again.takenAt!).toBe(true);
  });

  it('gives the first balance of an Account by when it was written, not by its date', async () => {
    const u = await newDbUser('t180');
    const card = await repos.accounts.create(u, usd('Card'), {
      amount: '-1500.50',
      recordedAt: '2026-12-09T09:00:00.000Z',
    });
    await repos.accounts.create(u, usd('Other'));
    await repos.balances.insert(u, {
      accountId: card.id,
      amount: '7',
      recordedAt: '2026-12-01T09:00:00.000Z',
      origin: 'manual',
      transferId: null,
      note: null,
    });
    const list = await repos.accounts.list(u);
    expect(list.map((a) => a.firstBalance?.amount ?? null).sort()).toEqual(['-1500.50', null]);
    expect(list.find((a) => a.id === card.id)!.firstBalance).toEqual(card.firstBalance);
    expect(Object.keys(card)).not.toContain('firstAmount');
  });

  it('has none for a month from the sheet', async () => {
    const u = await newDbUser('t180');
    await repos.snapshots.insertLegacy(u, [
      { month: '2026-10', takenOn: null, comment: null, totals: [] },
    ]);
    expect((await repos.snapshots.list(u))[0]!.takenAt).toBeNull();
  });
});
