import { it, expect } from 'vitest';
import { testDeps } from './helpers/deps.js';
import { localTime, reminder } from '../src/modules/push/application/reminder.js';
import { UID } from './helpers/http.js';
import { pushService } from '../src/modules/push/infrastructure/service.js';
import type { Sql } from '../src/shared/db/client.js';
import { createApp } from '../src/app.js';
it.each([
  ['2026-03-29T00:59Z', 'Europe/Lisbon', '2026-03-29', 0],
  ['2026-03-29T01:00Z', 'Europe/Lisbon', '2026-03-29', 2],
  ['2026-10-25T00:00Z', 'Europe/Lisbon', '2026-10-25', 1],
  ['2026-10-25T01:00Z', 'Europe/Lisbon', '2026-10-25', 1],
  ['2026-12-31T18:15Z', 'Asia/Kathmandu', '2027-01-01', 0],
  ['2026-01-01T04:30Z', 'America/New_York', '2025-12-31', 23],
] as const)('reads %s in %s', (at, zone, day, hour) => {
  expect(localTime(new Date(at), zone)).toEqual({ day, hour });
});
it('sends nothing on quiet days, combines calendar events and excludes details by default', async () => {
  const deps = testDeps();
  const p = {
    locale: 'ru' as const,
    hour: 10,
    zone: 'UTC',
    payday: true,
    balances: true,
    expenses: true,
    details: false,
  };
  const day = '2026-02-28';
  const read = () => reminder(deps, UID, p, day, null);
  expect(await read()).toBeNull();
  const common = { activeFrom: '2025-01-01', activeTo: null, currency: 'EUR' };
  const due = await deps.repos.expenses.insert(UID, {
    ...common,
    name: 'Orchard',
    amount: '142',
    categoryId: UID,
    billingDay: 1,
    billingMonth: 3,
    period: 'yearly',
    isEssential: true,
  });
  expect(await read()).toEqual({
    path: '/plan/expenses/' + due.id + '/edit',
    body: 'Завтра 1 списание',
    balances: false,
  });
  const source = await deps.repos.incomeSources.insert(UID, {
    ...common,
    name: 'Harvest',
    grossAmount: '458',
    taxRate: '0',
    commissionRate: '0',
    payDays: [31],
    isPrimary: true,
    defaultAccountId: null,
  });
  expect(await read()).toEqual({
    path: '/plan/income/' + source.id + '?record=1',
    body: 'Сегодня выплата. Запишите поступление\nЗавтра 1 списание',
    balances: false,
  });
  p.details = true;
  expect((await read())?.body).toMatch(/Harvest 458.*EUR\n.*Orchard 142.*EUR/);
  p.payday = p.expenses = false;
  expect(await read()).toBeNull();
});
it('does not advertise push before deployment', async () => {
  const app = createApp(testDeps());
  expect((await app.request('/push/state', { method: 'POST' })).status).toBe(503);
  expect((await app.request('/missing')).status).toBe(404);
});

import { loadEnv } from '../src/shared/env.js';
import { depsFromEnv } from '../src/bootstrap.js';
import { generateVAPIDKeys } from 'web-push';
import { vi } from 'vitest';

it('keeps the rest of the server available when push configuration is invalid', () => {
  const keys = generateVAPIDKeys();
  const base = {
    DATABASE_URL: 'postgres://localhost/example',
    CRON_SECRET: 'x'.repeat(32),
    SUPABASE_JWT_SECRET: 'y'.repeat(32),
    VAPID_SUBJECT: 'https://example.org',
    PUSH_ORIGIN: 'https://example.org',
    VAPID_PUBLIC_KEY: keys.publicKey,
    VAPID_PRIVATE_KEY: keys.privateKey,
  };
  expect(depsFromEnv(loadEnv(base)).push).toBeDefined();
  for (const extra of [
    { PUSH_ORIGIN: '' },
    { PUSH_ORIGIN: 'bad' },
    { VAPID_PUBLIC_KEY: 'wrong' },
    { VAPID_PRIVATE_KEY: generateVAPIDKeys().privateKey },
    { VAPID_SUBJECT: 'mailto:info@example.org' },
  ]) {
    expect(depsFromEnv(loadEnv({ ...base, ...extra })).push === undefined).toBe(true);
  }
  for (const PUSH_CRON_SECRET of ['', 'short']) {
    const deps = depsFromEnv(loadEnv({ ...base, PUSH_CRON_SECRET }));
    expect(deps.pushCronSecret).toBeUndefined();
    expect(deps.push).toBeDefined();
  }
});
it('does not ask for a recorded payday, including an early receipt', async () => {
  const deps = testDeps();
  const p = {
    locale: 'ru' as const,
    hour: 10,
    zone: 'UTC',
    payday: true,
    balances: false,
    expenses: false,
    details: false,
  };
  const source = await deps.repos.incomeSources.insert(UID, {
    activeFrom: '2025-01-01',
    activeTo: null,
    currency: 'EUR',
    name: 'Field',
    grossAmount: '500',
    taxRate: '0',
    commissionRate: '0',
    payDays: [15, 16],
    isPrimary: true,
    defaultAccountId: null,
  });
  const read = () => reminder(deps, UID, p, '2026-02-15', null);
  expect(await read()).not.toBeNull();
  for (const receivedOn of ['2026-02-15', '2026-02-14']) {
    const row = await deps.repos.inflows.insert(UID, {
      incomeSourceId: source.id,
      accountId: null,
      amount: '241',
      currency: 'EUR',
      receivedOn,
      creditedAmount: null,
      realisedRateToUsd: null,
      note: null,
    });
    expect(await read()).toBeNull();
    await deps.repos.inflows.delete(UID, row.id);
  }
});
it('uses the owner calendar for the thirtieth day since a manual balance', async () => {
  const deps = testDeps();
  vi.spyOn(deps.repos.accounts, 'list').mockResolvedValue([
    { archivedAt: null, balanceDeclaredAt: '2026-02-01T01:00Z' },
  ] as never);
  const p = {
    locale: 'ru' as const,
    hour: 10,
    zone: 'America/New_York',
    payday: false,
    balances: true,
    expenses: false,
    details: false,
  };
  expect(await reminder(deps, UID, p, '2026-03-02', null)).not.toBeNull();
  expect(await reminder(deps, UID, { ...p, zone: 'UTC' }, '2026-03-02', null)).toBeNull();
});

it('matches pay like the plan, leaving a smaller, much earlier bonus unassigned', async () => {
  const deps = testDeps();
  const p = {
    locale: 'ru' as const,
    hour: 10,
    zone: 'UTC',
    payday: true,
    balances: false,
    expenses: false,
    details: true,
  };
  const source = await deps.repos.incomeSources.insert(UID, {
    activeFrom: '2025-01-01',
    activeTo: null,
    currency: 'EUR',
    name: 'Field',
    grossAmount: '500',
    taxRate: '0',
    commissionRate: '0',
    payDays: [15],
    isPrimary: true,
    defaultAccountId: null,
  });
  const read = () => reminder(deps, UID, p, '2026-02-15', null);
  const record = (amount: string, receivedOn: string) =>
    deps.repos.inflows.insert(UID, {
      incomeSourceId: source.id,
      accountId: null,
      amount,
      currency: 'EUR',
      receivedOn,
      creditedAmount: null,
      realisedRateToUsd: null,
      note: null,
    });
  await record('500', '2026-01-15');
  await record('300', '2026-02-06');
  expect(await read()).not.toBeNull();
  await record('490', '2026-02-07');
  expect(await read()).toBeNull();
});
it('matches the outstanding parts when two paydays coincide at month end', async () => {
  const deps = testDeps();
  const p = {
    locale: 'ru' as const,
    hour: 10,
    zone: 'UTC',
    payday: true,
    balances: false,
    expenses: false,
    details: true,
  };
  const source = await deps.repos.incomeSources.insert(UID, {
    activeFrom: '2025-01-01',
    activeTo: null,
    currency: 'EUR',
    name: 'Field',
    grossAmount: '500',
    taxRate: '0',
    commissionRate: '0',
    payDays: [30, 31],
    isPrimary: true,
    defaultAccountId: null,
  });
  const read = () => reminder(deps, UID, p, '2026-02-28', null);
  const record = () =>
    deps.repos.inflows.insert(UID, {
      incomeSourceId: source.id,
      accountId: null,
      amount: '250',
      currency: 'EUR',
      receivedOn: '2026-02-28',
      creditedAmount: null,
      realisedRateToUsd: null,
      note: null,
    });
  expect((await read())?.body).toContain('500');
  await record();
  expect((await read())?.body).toContain('250');
  await record();
  expect(await read()).toBeNull();
});

it.each(['subscriptions', 'clock'])(
  'leaves the timestamp alone when a scan stops at %s',
  async (step) => {
    const error = new Error('scan interrupted');
    const query = vi.fn().mockResolvedValue([]);
    if (step === 'subscriptions') query.mockRejectedValueOnce(error);
    const deps = testDeps();
    if (step === 'clock')
      vi.spyOn(deps.clock, 'now').mockImplementation(() => {
        throw error;
      });
    const push = pushService(query as unknown as Sql, {
      ...generateVAPIDKeys(),
      subject: 'https://example.org',
      origin: 'https://example.org',
    });
    await expect(push.run(deps)).rejects.toBe(error);
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]![0].join('')).toMatch(/from push_subscriptions/i);
  },
);

it('matches receipts to earlier paydays only inside the period after the last close', async () => {
  const deps = testDeps();
  const source = await deps.repos.incomeSources.insert(UID, {
    activeFrom: '2025-01-01',
    activeTo: null,
    currency: 'EUR',
    name: 'Field',
    grossAmount: '500',
    taxRate: '0',
    commissionRate: '0',
    payDays: [13, 15],
    isPrimary: true,
    defaultAccountId: null,
  });
  await deps.repos.inflows.insert(UID, {
    incomeSourceId: source.id,
    accountId: null,
    amount: '250',
    currency: 'EUR',
    receivedOn: '2026-02-13',
    creditedAmount: null,
    realisedRateToUsd: null,
    note: null,
  });
  const read = () =>
    reminder(
      deps,
      UID,
      {
        locale: 'ru',
        hour: 10,
        zone: 'UTC',
        payday: true,
        balances: false,
        expenses: false,
        details: false,
      },
      '2026-02-15',
      null,
    );
  const close = (month: string, takenOn: string) =>
    deps.repos.snapshots.insertClosed(UID, {
      month,
      takenOn,
      plannedOutgoUsd: null,
      comment: null,
      balances: [],
      rates: [],
    });
  expect(await read()).toBeNull();
  await close('2026-01', '2026-01-31');
  expect((await read())?.path).toBe('/plan/income/' + source.id + '?record=1');
  await close('2026-02', '2026-02-13');
  expect(await read()).toBeNull();
});
