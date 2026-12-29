import { it, expect } from 'vitest';
import { testDeps } from './helpers/deps.js';
import { localTime, reminder } from '../src/modules/push/application/reminder.js';
import { UID } from './helpers/http.js';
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
