import { describe, expect, it } from 'vitest';
import { SAMPLE_CURRENCIES } from '@magermoney/domain';
import type { CurrencyDto } from '@magermoney/contracts';
import { createApp } from '../src/app.js';
import { enterCurrency } from '../src/modules/currencies/application/enter-currency.js';
import { MemoryUserCurrencyRepository } from '../src/modules/currencies/infrastructure/memory-user-currency-repository.js';
import { testDeps } from './helpers/deps.js';
import { authed, SECRET, UID } from './helpers/http.js';

/** What the person meets over HTTP. The locks behind it: `integration/pg-connected-currency`. */
const app = () =>
  createApp(
    testDeps({
      jwtSecret: SECRET,
      userCurrencies: new MemoryUserCurrencyRepository(
        SAMPLE_CURRENCIES as never as CurrencyDto[],
        {
          [UID]: ['EUR', 'USD'],
        },
      ),
    }),
  );

const bodies: [path: string, body: Record<string, unknown>][] = [
  ['/accounts', { name: 'Purse', bank: 'B', country: 'GE', kind: 'cash', isSpending: true }],
  ['/goals', { name: 'Boat', targetAmount: '100' }],
  ['/assets', { name: 'Bicycle' }],
  ['/expenses', { name: 'Flat', amount: '100', period: 'monthly', categoryName: 'Home' }],
  ['/budgets', { name: 'Food', monthlyLimit: '100' }],
  ['/income-sources', { name: 'Lessons', grossAmount: '100' }],
];

describe('a record in a currency that is not on the person’s list', () => {
  it.each(bodies)('POST and PATCH %s answer 400 CURRENCY_NOT_CONNECTED', async (path, body) => {
    const api = app();
    const refused = await authed(api, 'POST', path, { ...body, currency: 'GEL' });
    expect(refused.status).toBe(400);
    expect((await refused.json()).code).toBe('CURRENCY_NOT_CONNECTED');
    expect(await (await authed(api, 'GET', path)).json()).toEqual([]);

    const made = await authed(api, 'POST', path, { ...body, currency: 'EUR' });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: string };
    const moved = await authed(api, 'PATCH', `${path}/${id}`, { currency: 'GEL' });
    expect(moved.status).toBe(400);
    expect((await moved.json()).code).toBe('CURRENCY_NOT_CONNECTED');
    expect((await authed(api, 'PATCH', `${path}/${id}`, { currency: 'USD' })).status).toBe(200);
  });

  it('still says of a code no catalogue has that it is unknown', async () => {
    const res = await authed(app(), 'POST', '/goals', {
      name: 'Boat',
      targetAmount: '100',
      currency: 'XYZ',
    });
    expect((await res.json()).code).toBe('UNKNOWN_CURRENCY');
  });
});

/** The record is put into euros, and the lari taken off the list, while this write waits for the list. */
it('asks what the record is in only after the list has answered', async () => {
  let now = 'GEL';
  const userCurrencies = {
    hold: async () => {
      now = 'EUR';
      return false;
    },
  } as unknown as MemoryUserCurrencyRepository;
  const entered = await enterCurrency({ userCurrencies }, UID, 'GEL', async () => now);
  expect(entered._unsafeUnwrapErr().code).toBe('CURRENCY_NOT_CONNECTED');
});
