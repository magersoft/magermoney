import { expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import TransfersPage from '../src/modules/transfers/ui/TransfersPage.vue';
import { useDisplayCurrency } from '../src/modules/rates/application/use-display-currency';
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
          cur('USD'),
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
  const row = wrapper.get(`[data-testid="transfer-${id}"]`);
  expect(wrapper.get('time').attributes('datetime')).toBe('2025-03-02');
  const visible = wrapper.get('time').findAll('[aria-hidden="true"]');
  expect(visible.map((part) => part.text())).toEqual(['2', 'март', '2025']);
  expect(visible[1]!.classes()).not.toContain('uppercase');
  expect(row.attributes('data-slot')).toBe('transaction-row');
  const parts = (name: string) =>
    row.findAll(`[data-slot="amount-${name}"]`).map((part) => part.text().replace(/\s/g, ' '));
  expect(parts('sign')).toEqual(['−', '+']);
  expect(parts('lead')).toEqual(['€', 'BTC']);
  expect(parts('integer')).toEqual(['2 345', '0']);
  expect(parts('fraction')).toEqual([',67', ',12345678']);
  expect(row.find('[data-testid="transfer-equivalent"]').exists()).toBe(false);
  const display = useDisplayCurrency();
  display.set('USD');
  await flushPromises();
  expect(row.get('[data-testid="transfer-equivalent"]').text().replace(/\s/g, '')).toMatch(
    /Отправлено≈.*2720,98/,
  );
  display.set('EUR');
  wrapper.unmount();
});
