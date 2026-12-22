import { describe, expect, it } from 'vitest';
import { FixedClock } from '@magermoney/domain';
import type { SnapshotDto } from '@magermoney/contracts';
import { createApp } from '../src/app.js';
import type { NewAccount } from '../src/modules/accounts/application/account-repository.js';
import type { RateRow } from '../src/modules/rates/application/rate-repository.js';
import { MemoryRateRepository } from '../src/modules/rates/infrastructure/memory-rate-repository.js';
import { memoryRepos, testDeps } from './helpers/deps.js';
import { authed, OTHER, SECRET, UID } from './helpers/http.js';

const api = (base: string, value: string, date: string): RateRow => ({
  base,
  quote: 'USD',
  value,
  date,
  source: 'api',
  userId: null,
});

const account = (name: string, currency: string): NewAccount => ({
  name,
  bank: 'N26',
  country: 'DE',
  currency,
  kind: 'bank_account',
  cardType: null,
  isSpending: false,
  isPinned: false,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
  colorway: null,
  note: null,
  sortOrder: 0,
});

/**
 * November is closed on 2026-12-12. Each `on(day)` is the same person's data
 * seen by a server whose clock reads that day.
 */
async function setup() {
  const repos = memoryRepos();
  const rates = new MemoryRateRepository([api('EUR', '1.25', '2026-12-10')]);
  const main = await repos.accounts.create(UID, account('Main', 'EUR'), {
    amount: '1000',
    recordedAt: '2026-12-01T09:00:00.000Z',
  });
  const food = await repos.budgets.insert(UID, {
    name: 'Groceries',
    icon: null,
    monthlyLimit: '400',
    currency: 'EUR',
    activeFrom: '2025-01-01',
    activeTo: null,
  });
  const on = (day: string) =>
    createApp(
      testDeps({
        jwtSecret: SECRET,
        clock: new FixedClock(new Date(`${day}T10:00:00.000Z`)),
        repos,
        rates,
      }),
    );
  const res = await authed(on('2026-12-12'), 'POST', '/snapshots', {
    month: '2026-11',
    comment: 'Зарплата пришла позже',
  });
  expect(res.status).toBe(201);
  const closed = (await res.json()) as SnapshotDto;
  return { repos, rates, on, main, food, closed };
}

const retake = (
  app: ReturnType<Awaited<ReturnType<typeof setup>>['on']>,
  id: string,
  body: unknown,
  uid = UID,
) => authed(app, 'POST', `/snapshots/${id}/retake`, body, uid);

describe('POST /snapshots/{id}/retake', () => {
  it('freezes the month again: balances, rates, plan, the day and the comment', async () => {
    const { repos, rates, on, main, food, closed } = await setup();
    expect(closed.plannedOutgoUsd).toBe('500');
    await authed(on('2026-12-18'), 'POST', `/accounts/${main.id}/balances`, {
      amount: '1200.75',
      recordedAt: '2026-12-18T09:00:00.000Z',
    });
    rates.rows.push(api('EUR', '1.3', '2026-12-19'));
    expect(
      (await authed(on('2026-12-19'), 'PATCH', `/budgets/${food.id}`, { monthlyLimit: '500' }))
        .status,
    ).toBe(200);
    const added = await repos.accounts.create(UID, account('Cash', 'USD'));

    const res = await retake(on('2026-12-20'), closed.id, { comment: 'Забыл про наличные' });
    expect(res.status).toBe(200);
    const dto = (await res.json()) as SnapshotDto;
    expect(dto).toMatchObject({
      id: closed.id,
      month: '2026-11',
      kind: 'closed',
      takenOn: '2026-12-20',
      comment: 'Забыл про наличные',
      // 500 EUR × 1.3
      plannedOutgoUsd: '650',
      rates: [{ base: 'EUR', valueInUsd: '1.3' }],
    });
    expect([...dto.balances].sort((a, b) => a.accountId.localeCompare(b.accountId))).toEqual(
      [
        { accountId: main.id, amount: '1200.75', currency: 'EUR' },
        { accountId: added.id, amount: '0', currency: 'USD' },
      ].sort((a, b) => a.accountId.localeCompare(b.accountId)),
    );
    expect(await (await authed(on('2026-12-20'), 'GET', '/snapshots')).json()).toEqual([dto]);
  });

  it('is refused once the month of the close is over', async () => {
    const { on, closed } = await setup();
    const res = await retake(on('2027-01-02'), closed.id, { comment: 'Поздно' });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('snapshot_not_retakeable');
    // The last day of the month of the close still allows it.
    expect((await retake(on('2026-12-31'), closed.id, { comment: 'Успел' })).status).toBe(200);
  });

  it('is refused for a legacy month', async () => {
    const { repos, on } = await setup();
    await repos.snapshots.insertLegacy(UID, [
      { month: '2026-12', takenOn: '2026-12-15', comment: null, totals: [] },
    ]);
    const [legacy] = (await repos.snapshots.list(UID)).filter((s) => s.kind === 'legacy');
    const res = await retake(on('2026-12-20'), legacy!.id, { comment: 'Нельзя' });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('snapshot_not_retakeable');
  });

  it('is refused for a month that is not the latest, even in the month of its close', async () => {
    const { repos, on, main } = await setup();
    // October closed late, on the first of December, before November was.
    const october = await repos.snapshots.insertClosed(UID, {
      month: '2026-10',
      takenOn: '2026-12-01',
      plannedOutgoUsd: null,
      comment: null,
      balances: [{ accountId: main.id, amount: '900', currency: 'EUR' }],
      rates: [],
    });
    const res = await retake(on('2026-12-20'), october!.id, { comment: 'Не последний' });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('snapshot_not_retakeable');
    expect((await repos.snapshots.findById(UID, october!.id))!.balances[0]!.amount).toBe('900');
  });

  it('needs a comment', async () => {
    const { on, closed } = await setup();
    for (const body of [{ comment: '' }, { comment: '   ' }, {}]) {
      const res = await retake(on('2026-12-20'), closed.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it('answers 404 for another person’s Snapshot and an unknown id, changing nothing', async () => {
    const { on, closed } = await setup();
    const theirs = await retake(on('2026-12-20'), closed.id, { comment: 'Чужой' }, OTHER);
    expect(theirs.status).toBe(404);
    const unknown = await retake(on('2026-12-20'), '9b7c6d5e-4f3a-4b2c-8d1e-0f9a8b7c6d5e', {
      comment: 'Нет такого',
    });
    expect(unknown.status).toBe(404);
    const [kept] = (await (
      await authed(on('2026-12-20'), 'GET', '/snapshots')
    ).json()) as SnapshotDto[];
    expect(kept).toEqual(closed);
  });

  it('refuses, changing nothing, when something planned has no rate that day', async () => {
    const { repos, on, closed } = await setup();
    await repos.budgets.insert(UID, {
      name: 'Coins',
      icon: null,
      monthlyLimit: '0.01',
      currency: 'BTC',
      activeFrom: '2025-01-01',
      activeTo: null,
    });
    const res = await retake(on('2026-12-20'), closed.id, { comment: 'Без курса' });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'RATE_MISSING' });
    const [kept] = (await (
      await authed(on('2026-12-20'), 'GET', '/snapshots')
    ).json()) as SnapshotDto[];
    expect(kept).toEqual(closed);
  });
});
