import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import GoalFormPage from '../src/modules/goals/ui/GoalFormPage.vue';
import AssetFormPage from '../src/modules/assets/ui/AssetFormPage.vue';
import AssetPage from '../src/modules/assets/ui/AssetPage.vue';
import { apiOf, cur, json, mountAt } from './fixtures/income-mount.js';
import { pickCurrency } from './fixtures/currency-picker.js';

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) };
});

const id = '11111111-1111-4111-8111-111111111111';
const existing = { id, name: 'Test', currency: 'BTC', icon: null, color: null, archivedAt: null };
const goal = {
  ...existing,
  targetAmount: '0.12345678',
  targetDate: null,
  achievedAt: null,
  sortOrder: 0,
};
const asset = {
  ...existing,
  purchasePrice: '0.12345678',
  countsInTotal: false,
  acquiredOn: null,
  value: null,
  valuedOn: null,
};

function recording(amount: string | null = asset.purchasePrice, currency = 'BTC') {
  const writes: { method: string; body: Record<string, unknown> }[] = [];
  const fetch = apiOf((path, init) => {
    if (path === '/me/currencies')
      return json([
        cur('USD'),
        cur('EUR'),
        { ...cur('BTC'), kind: 'crypto', scale: 8, rateSource: 'coingecko' },
      ]);
    const method = init?.method ?? 'GET';
    if (method === 'GET') {
      if (path === '/goals') return json([{ ...goal, currency, targetAmount: amount }]);
      if (path === '/assets') return json([{ ...asset, currency, purchasePrice: amount }]);
      return undefined;
    }
    const body = JSON.parse(String(init?.body));
    writes.push({ method, body });
    if (path.endsWith('/valuations')) return json({ id, assetId: id, ...body }, 201);
    return json(
      { ...(path.startsWith('/goals') ? goal : asset), ...body },
      method === 'POST' ? 201 : 200,
    );
  });
  return { fetch, writes };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe.each([
  { kind: 'goal', component: GoalFormPage, field: 'goal-target', key: 'targetAmount' },
  { kind: 'asset', component: AssetFormPage, field: 'asset-price', key: 'purchasePrice' },
])('$kind currency precision', ({ kind, component, field, key }) => {
  it.each([
    ['EUR', '12.3456'],
    ['BTC', '0.123456780'],
  ])(
    'renames a legacy %s record without validating or rewriting its amount',
    async (currency, amount) => {
      const { fetch, writes } = recording(amount, currency);
      const { wrapper } = await mountAt(component, `/${kind}s/${id}/edit`, fetch);
      await flushPromises();
      const input = wrapper.get(`[data-testid="${field}"] input`);
      await input.trigger('focus');
      await input.trigger('blur');
      expect(input.attributes('aria-invalid')).not.toBe('true');
      expect((input.element as HTMLInputElement).value).toBe(amount.replace('.', ','));
      await wrapper.get(`[data-testid="${kind}-name"] input`).setValue('Renamed');
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      expect(writes).toEqual([
        { method: 'PATCH', body: expect.objectContaining({ name: 'Renamed' }) },
      ]);
      expect(writes[0]?.body).not.toHaveProperty(key);
      wrapper.unmount();
    },
  );

  it('sends a legacy amount as it is stored once its currency was changed and put back', async () => {
    const { fetch, writes } = recording('12.3456', 'EUR');
    const { wrapper } = await mountAt(component, `/${kind}s/${id}/edit`, fetch);
    await flushPromises();
    const picker = wrapper.get(`[data-testid="${kind}-currency"]`).element;
    const input = wrapper.get(`[data-testid="${field}"] input`);
    await pickCurrency(picker, 'USD');
    expect(input.attributes('aria-invalid')).toBe('true');
    await pickCurrency(picker, 'EUR');
    expect(input.attributes('aria-invalid')).not.toBe('true');
    await wrapper.get(`[data-testid="${kind}-name"] input`).setValue('Renamed');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(writes).toEqual([
      { method: 'PATCH', body: { name: 'Renamed', currency: 'EUR', [key]: '12.3456' } },
    ]);
    wrapper.unmount();
  });

  it('checks a legacy amount even when switching between currencies of the same scale', async () => {
    const { fetch, writes } = recording('12.3456', 'EUR');
    const { wrapper } = await mountAt(component, `/${kind}s/${id}/edit`, fetch);
    await flushPromises();
    await pickCurrency(wrapper.get(`[data-testid="${kind}-currency"]`).element, 'USD');
    const input = wrapper.get(`[data-testid="${field}"] input`);
    expect(input.attributes('aria-invalid')).toBe('true');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(writes).toHaveLength(0);
    await input.setValue('12,3400');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(writes).toHaveLength(0);
    await input.setValue('12,34');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(writes[0]?.body).toMatchObject({ currency: 'USD', [key]: '12.34' });
    wrapper.unmount();
  });

  it('preserves the draft, blocks too many places after a switch, and saves when it fits again', async () => {
    const { fetch, writes } = recording();
    const { wrapper } = await mountAt(component, `/${kind}s/new`, fetch);
    await flushPromises();
    await wrapper.get(`[data-testid="${kind}-name"] input`).setValue('Test');
    const picker = wrapper.get(`[data-testid="${kind}-currency"]`).element;
    const input = wrapper.get(`[data-testid="${field}"] input`);
    await pickCurrency(picker, 'BTC');
    await input.setValue('0,12345678');
    await input.trigger('blur');
    await pickCurrency(picker, 'EUR');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(writes).toHaveLength(0);
    expect(input.attributes('aria-invalid')).toBe('true');
    expect((input.element as HTMLInputElement).value).toBe('0,12345678');
    await pickCurrency(picker, 'BTC');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(writes).toEqual([
      { method: 'POST', body: expect.objectContaining({ currency: 'BTC', [key]: '0.12345678' }) },
    ]);
    wrapper.unmount();
  });

  it('never sends the previous value while an edit is invalid, then sends the corrected fraction', async () => {
    const { fetch, writes } = recording();
    const { wrapper } = await mountAt(component, `/${kind}s/${id}/edit`, fetch);
    await flushPromises();
    const input = wrapper.get(`[data-testid="${field}"] input`);
    expect((input.element as HTMLInputElement).value).toBe('0,12345678');
    await input.setValue('0,123456789');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(writes).toHaveLength(0);
    await input.setValue('0,00000001');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(writes).toEqual([
      { method: 'PATCH', body: expect.objectContaining({ currency: 'BTC', [key]: '0.00000001' }) },
    ]);
    wrapper.unmount();
  });
});

it('values an asset in its own currency even before the first valuation', async () => {
  const { fetch, writes } = recording(null);
  const { wrapper } = await mountAt(AssetPage, `/assets/${id}`, fetch, {}, true);
  await flushPromises();
  await wrapper.get('[data-testid="asset-revalue-open"]').trigger('click');
  await flushPromises();
  const sheet = new DOMWrapper(document.body).get('[data-testid="valuation-sheet"]');
  const input = sheet.get('[data-slot="quick-action-amount"] input');
  await input.setValue('1');
  await input.setValue('0,123456789');
  await sheet.get('[data-slot="quick-action-confirm"]').trigger('click');
  await flushPromises();
  expect(writes).toHaveLength(0);
  await input.setValue('0,00000001');
  await sheet.get('[data-slot="quick-action-confirm"]').trigger('click');
  await flushPromises();
  expect(writes[0]?.body.value).toBe('0.00000001');
  wrapper.unmount();
});
