import { describe, expect, it } from 'vitest';
import { FixedClock } from '@magermoney/domain';
import type { SnapshotDto } from '@magermoney/contracts';
import { createApp } from '../src/app.js';
import type { NewAccount } from '../src/modules/accounts/application/account-repository.js';
import { MemoryRateRepository } from '../src/modules/rates/infrastructure/memory-rate-repository.js';
import type { RateRow } from '../src/modules/rates/application/rate-repository.js';
import { memoryRepos, testDeps } from './helpers/deps.js';
import { authed, OTHER, SECRET, UID } from './helpers/http.js';

/** The day of every close below: November is over, December is still running. */
const NOW = new Date('2026-12-12T10:00:00.000Z');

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

async function setup() {
  const repos = memoryRepos();
  const rates = new MemoryRateRepository([
    api('EUR', '1.25', '2026-12-10'),
    // Published after the close: not the rate of that day.
    api('EUR', '1.40', '2026-12-13'),
    api('RUB', '0.0125', '2026-12-12'),
    // The person's own rate of the same day beats the loaded one.
    { ...api('RUB', '0.013', '2026-12-12'), source: 'manual', userId: UID },
    // Nobody's Account is in pounds, and the close keeps it all the same.
    api('GBP', '1.27', '2026-12-01'),
    // Someone else's rate is not visible to this person.
    { ...api('KZT', '0.002', '2026-12-12'), source: 'manual', userId: OTHER },
  ]);
  const at = '2026-12-01T09:00:00.000Z';
  const main = await repos.accounts.create(UID, account('Main', 'EUR'), {
    amount: '1000.50',
    recordedAt: at,
  });
  const card = await repos.accounts.create(UID, account('Card', 'RUB'), {
    amount: '-2500',
    recordedAt: at,
  });
  const empty = await repos.accounts.create(UID, account('Empty', 'USD'));
  const old = await repos.accounts.create(UID, account('Old', 'USD'), {
    amount: '9',
    recordedAt: at,
  });
  await repos.accounts.setArchived(UID, old.id, at);
  const theirs = await repos.accounts.create(OTHER, account('Theirs', 'EUR'), {
    amount: '5',
    recordedAt: at,
  });
  await repos.expenses.insert(UID, {
    categoryId: 'c1',
    name: 'Rent',
    amount: '100',
    currency: 'EUR',
    period: 'monthly',
    billingDay: 5,
    billingMonth: null,
    isEssential: true,
    activeFrom: '2025-01-01',
    activeTo: null,
  });
  const food = await repos.budgets.insert(UID, {
    name: 'Groceries',
    icon: null,
    monthlyLimit: '8000',
    currency: 'RUB',
    activeFrom: '2025-01-01',
    activeTo: null,
  });
  const app = createApp(testDeps({ jwtSecret: SECRET, clock: new FixedClock(NOW), repos, rates }));
  return { app, repos, main, card, empty, old, theirs, food };
}

const close = (
  app: Awaited<ReturnType<typeof setup>>['app'],
  body: unknown,
  uid = UID,
  key?: string,
) => authed(app, 'POST', '/snapshots', body, uid, key ? { 'idempotency-key': key } : {});

const sortBy = <T>(rows: T[], key: (r: T) => string) =>
  [...rows].sort((a, b) => key(a).localeCompare(key(b)));

describe('GET /snapshots', () => {
  it('is empty before the first close, and lists only the caller’s months', async () => {
    const { app } = await setup();
    expect(await (await authed(app, 'GET', '/snapshots')).json()).toEqual([]);
    expect((await close(app, { month: '2026-11' })).status).toBe(201);
    expect(await (await authed(app, 'GET', '/snapshots')).json()).toHaveLength(1);
    expect(await (await authed(app, 'GET', '/snapshots', undefined, OTHER)).json()).toEqual([]);
  });

  it('lists months in order, a legacy month with its totals and nothing else', async () => {
    const { app, repos } = await setup();
    await repos.snapshots.insertLegacy(UID, [
      {
        month: '2026-10',
        takenOn: '2026-11-11',
        comment: 'Из таблицы',
        totals: [
          { currency: 'USD', amount: '1000' },
          { currency: 'EUR', amount: '800' },
          { currency: 'RUB', amount: '90000' },
        ],
      },
      { month: '2026-09', takenOn: null, comment: null, totals: [] },
    ]);
    expect((await close(app, { month: '2026-11' })).status).toBe(201);
    const list = (await (await authed(app, 'GET', '/snapshots')).json()) as SnapshotDto[];
    expect(list.map((s) => [s.month, s.kind])).toEqual([
      ['2026-09', 'legacy'],
      ['2026-10', 'legacy'],
      ['2026-11', 'closed'],
    ]);
    expect(list[1]).toMatchObject({
      takenOn: '2026-11-11',
      plannedOutgoUsd: null,
      comment: 'Из таблицы',
      balances: [],
      rates: [],
    });
    expect(sortBy(list[1]!.totals, (t) => t.currency)).toEqual([
      { currency: 'EUR', amount: '800' },
      { currency: 'RUB', amount: '90000' },
      { currency: 'USD', amount: '1000' },
    ]);
  });
});

describe('POST /snapshots', () => {
  it('freezes the latest balance of every active Account, the rates of the day and the plan', async () => {
    const { app, main, card, empty } = await setup();
    const res = await close(app, { month: '2026-11', comment: ' Отпуск ' });
    expect(res.status).toBe(201);
    const dto = (await res.json()) as SnapshotDto;
    expect(dto).toMatchObject({
      month: '2026-11',
      kind: 'closed',
      takenOn: '2026-12-12',
      comment: 'Отпуск',
      totals: [],
    });
    // 100 EUR × 1.25 + 8000 RUB × 0.013 (the person's own rate) = 125 + 104
    expect(dto.plannedOutgoUsd).toBe('229');
    expect(sortBy(dto.balances, (b) => b.accountId)).toEqual(
      sortBy(
        [
          { accountId: main.id, amount: '1000.5', currency: 'EUR' },
          { accountId: card.id, amount: '-2500', currency: 'RUB' },
          { accountId: empty.id, amount: '0', currency: 'USD' },
        ],
        (b) => b.accountId,
      ),
    );
    expect(sortBy(dto.rates, (r) => r.base)).toEqual([
      { base: 'EUR', valueInUsd: '1.25' },
      { base: 'GBP', valueInUsd: '1.27' },
      { base: 'RUB', valueInUsd: '0.013' },
    ]);
    expect(await (await authed(app, 'GET', '/snapshots')).json()).toEqual([dto]);
  });

  it('closes against the caller’s own Accounts and rates only', async () => {
    const { app, theirs } = await setup();
    const dto = (await (await close(app, { month: '2026-11' }, OTHER)).json()) as SnapshotDto;
    expect(dto.balances).toEqual([{ accountId: theirs.id, amount: '5', currency: 'EUR' }]);
    expect(dto.plannedOutgoUsd).toBeNull();
    expect(dto.rates.map((r) => r.base).sort()).toEqual(['EUR', 'GBP', 'KZT', 'RUB']);
    expect(dto.rates.find((r) => r.base === 'RUB')?.valueInUsd).toBe('0.0125');
  });

  it('refuses a month that is not the one to close: still running, or not next in line', async () => {
    const { app } = await setup();
    for (const month of ['2026-12', '2026-10', '2027-01']) {
      const res = await close(app, { month });
      expect(res.status, month).toBe(409);
      expect((await res.json()).code, month).toBe('month_not_closable');
    }
    expect(await (await authed(app, 'GET', '/snapshots')).json()).toEqual([]);
  });

  it('says a month is already closed when it is closed a second time', async () => {
    const { app } = await setup();
    expect((await close(app, { month: '2026-11' })).status).toBe(201);
    const again = await close(app, { month: '2026-11' });
    expect(again.status).toBe(409);
    expect((await again.json()).code).toBe('month_already_closed');
    expect(await (await authed(app, 'GET', '/snapshots')).json()).toHaveLength(1);
  });

  it('answers a repeat with the same Idempotency-Key with the first answer, writing nothing', async () => {
    const { app } = await setup();
    const key = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
    const first = await close(app, { month: '2026-11' }, UID, key);
    const repeat = await close(app, { month: '2026-11' }, UID, key);
    expect(repeat.status).toBe(201);
    expect(repeat.headers.get('idempotent-replayed')).toBe('true');
    expect(await repeat.json()).toEqual(await first.json());
    expect(await (await authed(app, 'GET', '/snapshots')).json()).toHaveLength(1);
  });

  it('refuses a close with no active Account', async () => {
    const { app, repos, main, card, empty } = await setup();
    for (const a of [main, card, empty])
      await repos.accounts.setArchived(UID, a.id, NOW.toISOString());
    const res = await close(app, { month: '2026-11' });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('no_accounts');
    const nobody = await close(app, { month: '2026-11' }, '33333333-3333-4333-8333-333333333333');
    expect((await nobody.json()).code).toBe('no_accounts');
  });

  it('refuses, storing nothing, when something planned has no rate that day', async () => {
    const { app, repos } = await setup();
    await repos.budgets.insert(UID, {
      name: 'Coins',
      icon: null,
      monthlyLimit: '0.01',
      currency: 'BTC',
      activeFrom: '2025-01-01',
      activeTo: null,
    });
    const res = await close(app, { month: '2026-11' });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'RATE_MISSING' });
    expect(await (await authed(app, 'GET', '/snapshots')).json()).toEqual([]);
  });

  it('keeps the frozen plan when a Budget is changed after the close', async () => {
    const { app, food } = await setup();
    const res = await close(app, { month: '2026-11' });
    expect(res.status).toBe(201);
    const closed = (await res.json()) as SnapshotDto;
    const edit = await authed(app, 'PATCH', `/budgets/${food.id}`, { monthlyLimit: '80000' });
    expect(edit.status).toBe(200);
    const [kept] = (await (await authed(app, 'GET', '/snapshots')).json()) as SnapshotDto[];
    expect(kept!.plannedOutgoUsd).toBe(closed.plannedOutgoUsd);
    expect(kept!.plannedOutgoUsd).toBe('229');
  });

  it('refuses a malformed month and a comment over 500 characters', async () => {
    const { app } = await setup();
    expect((await close(app, { month: '2026-13' })).status).toBe(400);
    expect((await close(app, { month: '2026-11', comment: 'я'.repeat(501) })).status).toBe(400);
    expect((await close(app, { month: '2026-11', comment: 'я'.repeat(500) })).status).toBe(201);
  });
});
