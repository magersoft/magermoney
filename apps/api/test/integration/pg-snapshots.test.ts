import { describe, expect, it } from 'vitest';
import { CurrencyRegistry, FixedClock } from '@magermoney/domain';
import { pgRepos, pgUnitOfWork } from '../../src/shared/db/pg-unit-of-work.js';
import { PgSnapshotRepository } from '../../src/modules/snapshots/infrastructure/pg-snapshot-repository.js';
import { closeMonth } from '../../src/modules/snapshots/application/close.js';
import { retakeSnapshot } from '../../src/modules/snapshots/application/retake.js';
import { newDbUser, sql, usd } from './helpers.js';

const repo = new PgSnapshotRepository(sql);
const accounts = pgRepos(sql).accounts;
const frozen = (accountId: string) => ({
  takenOn: '2026-12-12',
  plannedOutgoUsd: '229.125',
  comment: 'Отпуск',
  balances: [{ accountId, amount: '-2500.10', currency: 'USD' }],
  rates: [
    { base: 'RUB', valueInUsd: '0.013' },
    { base: 'EUR', valueInUsd: '1.25' },
  ],
});

describe('PgSnapshotRepository', () => {
  it('stores a closed month with its balances and rates, and lists it only to its owner', async () => {
    const u = await newDbUser('p5');
    const other = await newDbUser('p5');
    const a = (await accounts.create(u, usd('Main'))).id;
    const row = await repo.insertClosed(u, { month: '2026-11', ...frozen(a) });
    expect(row).toMatchObject({
      userId: u,
      month: '2026-11',
      kind: 'closed',
      takenOn: '2026-12-12',
      plannedOutgoUsd: '229.125',
      comment: 'Отпуск',
      balances: [{ accountId: a, amount: '-2500.10', currency: 'USD' }],
      // By base, whatever the order they were written in.
      rates: [
        { base: 'EUR', valueInUsd: '1.25' },
        { base: 'RUB', valueInUsd: '0.013' },
      ],
      totals: [],
    });
    expect(await repo.list(u)).toEqual([row]);
    expect(await repo.findById(u, row!.id)).toEqual(row);
    expect(await repo.list(other)).toEqual([]);
    expect(await repo.findById(other, row!.id)).toBeNull();
  });

  it('writes nothing for a month the person already has', async () => {
    const u = await newDbUser('p5');
    const a = (await accounts.create(u, usd('Main'))).id;
    expect(await repo.insertClosed(u, { month: '2026-11', ...frozen(a) })).not.toBeNull();
    expect(await repo.insertClosed(u, { month: '2026-11', ...frozen(a), comment: 'x' })).toBeNull();
    const [only] = await repo.list(u);
    expect(only!.comment).toBe('Отпуск');
  });

  it('replaces what a closed month froze, its day and its comment, and nobody else’s', async () => {
    const u = await newDbUser('p5');
    const other = await newDbUser('p5');
    const a = (await accounts.create(u, usd('Main'))).id;
    const b = (await accounts.create(u, usd('New'))).id;
    const row = (await repo.insertClosed(u, { month: '2026-11', ...frozen(a) }))!;
    expect(await repo.replaceClosed(other, row.id, { ...frozen(a), comment: 'x' })).toBeNull();
    const retaken = await repo.replaceClosed(u, row.id, {
      takenOn: '2026-12-20',
      plannedOutgoUsd: null,
      comment: 'Забыл про вклад',
      balances: [{ accountId: b, amount: '10', currency: 'USD' }],
      rates: [{ base: 'EUR', valueInUsd: '1.3' }],
    });
    expect(retaken).toMatchObject({
      id: row.id,
      month: '2026-11',
      takenOn: '2026-12-20',
      plannedOutgoUsd: null,
      comment: 'Забыл про вклад',
      balances: [{ accountId: b, amount: '10', currency: 'USD' }],
      rates: [{ base: 'EUR', valueInUsd: '1.3' }],
    });
    expect(await repo.list(u)).toEqual([retaken]);
  });

  it('keeps legacy months with their totals, and deletes only legacy ones of the months named', async () => {
    const u = await newDbUser('p5');
    const a = (await accounts.create(u, usd('Main'))).id;
    const written = await repo.insertLegacy(u, [
      {
        month: '2026-09',
        takenOn: null,
        comment: null,
        totals: [
          { currency: 'USD', amount: '1000' },
          { currency: 'RUB', amount: '90000.5' },
          { currency: 'EUR', amount: '800' },
        ],
      },
      { month: '2026-10', takenOn: '2026-11-11', comment: 'Из таблицы', totals: [] },
    ]);
    expect(written).toBe(2);
    await repo.insertClosed(u, { month: '2026-11', ...frozen(a) });
    const list = await repo.list(u);
    expect(list.map((s) => [s.month, s.kind])).toEqual([
      ['2026-09', 'legacy'],
      ['2026-10', 'legacy'],
      ['2026-11', 'closed'],
    ]);
    expect(list[0]).toMatchObject({
      takenOn: null,
      plannedOutgoUsd: null,
      balances: [],
      rates: [],
      totals: [
        { currency: 'EUR', amount: '800' },
        { currency: 'RUB', amount: '90000.5' },
        { currency: 'USD', amount: '1000' },
      ],
    });
    expect(list[1]).toMatchObject({ takenOn: '2026-11-11', comment: 'Из таблицы' });
    expect(await repo.replaceClosed(u, list[1]!.id, frozen(a))).toBeNull();
    const other = await newDbUser('p5');
    expect(await repo.deleteLegacy(other, ['2026-09', '2026-10'])).toBe(0);
    expect(await repo.deleteLegacy(u, ['2026-09', '2026-11'])).toBe(1);
    expect((await repo.list(u)).map((s) => s.month)).toEqual(['2026-10', '2026-11']);
  });
});

describe('closing a month in Postgres', () => {
  const deps = (day: string) => ({
    uow: pgUnitOfWork(sql),
    repos: pgRepos(sql),
    registry: CurrencyRegistry.sample(),
    clock: new FixedClock(new Date(`${day}T10:00:00.000Z`)),
  });
  /**
   * The person's own rate. The database may also hold loaded rates (the seed,
   * other tests), and those are frozen too, so the tests look for this one
   * rather than expecting it alone.
   */
  const euroRate = (u: string) =>
    sql`insert into rates (base, quote, value, date, source, user_id)
        values ('EUR', 'USD', '1.25', '2026-12-10', 'manual', ${u})`;

  it('freezes the balances in one transaction and leaves two parallel closes with one Snapshot', async () => {
    const u = await newDbUser('p5');
    await accounts.create(u, usd('Main'), { amount: '100', recordedAt: '2026-12-01T00:00:00Z' });
    await euroRate(u);
    const close = () => closeMonth(deps('2026-12-12'))(u, { month: '2026-11' });
    const [first, second] = await Promise.all([close(), close()]);
    const results = [first, second];
    expect(results.filter((r) => r.isOk())).toHaveLength(1);
    const refused = results.find((r) => r.isErr());
    expect(refused?._unsafeUnwrapErr()).toMatchObject({ code: 'month_already_closed' });
    const [stored] = await repo.list(u);
    expect(stored).toMatchObject({
      month: '2026-11',
      balances: [{ amount: '100', currency: 'USD' }],
    });
    expect(stored!.rates).toContainEqual({ base: 'EUR', valueInUsd: '1.25' });
  });

  it('lets two parallel retakes through one after the other, the second never tripping on the first one’s rows', async () => {
    const u = await newDbUser('p5');
    const a = (
      await accounts.create(u, usd('Main'), {
        amount: '100',
        recordedAt: '2026-12-01T00:00:00Z',
      })
    ).id;
    await euroRate(u);
    const closed = (await closeMonth(deps('2026-12-12'))(u, { month: '2026-11' }))._unsafeUnwrap();
    await accounts.create(u, usd('Cash'), { amount: '7.5', recordedAt: '2026-12-15T00:00:00Z' });
    const again = (comment: string) =>
      retakeSnapshot(deps('2026-12-20'))(u, closed.id, { comment });
    const results = await Promise.all([again('Первая'), again('Вторая')]);
    expect(results.map((r) => r.isOk())).toEqual([true, true]);
    const [stored] = await repo.list(u);
    expect(stored!.id).toBe(closed.id);
    expect(stored!.takenOn).toBe('2026-12-20');
    expect(['Первая', 'Вторая']).toContain(stored!.comment);
    expect(stored!.balances).toHaveLength(2);
    expect(stored!.balances.find((b) => b.accountId === a)?.amount).toBe('100');
    expect(stored!.rates).toContainEqual({ base: 'EUR', valueInUsd: '1.25' });
    /* One rate per currency: the second retake replaced the first one's rows, it did not add to them. */
    const bases = stored!.rates.map((r) => r.base);
    expect(new Set(bases).size).toBe(bases.length);
  });

  it('refuses a retake that a close of the next month overtook while it waited on the Accounts', async () => {
    const u = await newDbUser('p5');
    const a = (
      await accounts.create(u, usd('Main'), {
        amount: '100',
        recordedAt: '2026-12-01T00:00:00Z',
      })
    ).id;
    await euroRate(u);
    // October closed late, on the first of December; November is next in line.
    const october = (await repo.insertClosed(u, {
      month: '2026-10',
      takenOn: '2026-12-01',
      plannedOutgoUsd: null,
      comment: null,
      balances: [{ accountId: a, amount: '90', currency: 'USD' }],
      rates: [],
    }))!;
    // The close writes November and holds its transaction open; the retake
    // reads October as the latest month and then waits on the Account lock.
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const timer = setTimeout(open, 400);
    const held = (async (fn) =>
      pgUnitOfWork(sql)(async (repos) => {
        const result = await fn(repos);
        await gate;
        return result;
      })) as ReturnType<typeof deps>['uow'];
    const closing = closeMonth({ ...deps('2026-12-12'), uow: held })(u, { month: '2026-11' });
    await new Promise((r) => setTimeout(r, 100));
    const retaking = retakeSnapshot(deps('2026-12-12'))(u, october.id, { comment: 'Не последний' });
    const [closed, retaken] = await Promise.all([closing, retaking]);
    clearTimeout(timer);
    expect(closed.isOk()).toBe(true);
    expect(retaken._unsafeUnwrapErr()).toMatchObject({ code: 'snapshot_not_retakeable' });
    expect((await repo.findById(u, october.id))!.balances[0]!.amount).toBe('90');
  });
});
