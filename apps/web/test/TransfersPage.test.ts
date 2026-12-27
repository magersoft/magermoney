import { expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import TransfersPage from '../src/modules/transfers/ui/TransfersPage.vue';
import { acc, apiOf, cur, json, mountAt } from './fixtures/income-mount.js';

it('localizes both sides of a transfer without losing the wallet fraction', async () => {
  const from = '11111111-1111-4111-8111-111111111111';
  const to = '22222222-2222-4222-8222-222222222222';
  const id = '33333333-3333-4333-8333-333333333333';
  const { wrapper } = await mountAt(
    TransfersPage,
    '/transfers',
    apiOf((path) => {
      if (path === '/accounts') return json([acc(from, 'EUR'), acc(to, 'BTC')]);
      if (path === '/me/currencies')
        return json([
          cur('EUR'),
          { ...cur('BTC'), kind: 'crypto', symbol: '₿', scale: 8, rateSource: 'coingecko' },
        ]);
      if (path.startsWith('/transfers'))
        return json([
          {
            id,
            fromAccountId: from,
            toAccountId: to,
            amountSent: '2345.67',
            amountReceived: '0.12345678',
            occurredAt: '2025-03-02T12:00:00Z',
            fee: null,
            realisedRate: '0.00005263178',
            note: null,
          },
        ]);
      return undefined;
    }),
    {},
    true,
  );
  await flushPromises();
  const text = wrapper.get(`[data-testid="transfer-${id}"]`).text().replace(/\s/g, ' ');
  expect(text).toContain('−€ 2 345,67');
  expect(text).toContain('+BTC 0,12345678');
  wrapper.unmount();
});
