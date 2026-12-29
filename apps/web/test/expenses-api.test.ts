import { describe, expect, it, vi } from 'vitest';
import { expensesApi } from '../src/modules/expenses/infrastructure/expenses-api.js';

const dto = {
  id: '11111111-1111-4111-8111-111111111111',
  categoryId: '22222222-2222-4222-8222-222222222222',
  name: 'Rent',
  amount: '1400',
  currency: 'EUR',
  period: 'monthly',
  billingDay: 5,
  billingMonth: null,
  isEssential: true,
  activeFrom: '2026-01-01',
  activeTo: null,
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('expensesApi', () => {
  it('lists expenses and categories through the contract', async () => {
    const fetch = vi.fn(async (path: string) =>
      path === '/expenses'
        ? json([dto])
        : json([{ id: dto.categoryId, name: 'Housing', icon: null, sortOrder: 0 }]),
    );
    const api = expensesApi({ fetch });
    expect((await api.list())[0]?.name).toBe('Rent');
    expect((await api.categories())[0]?.name).toBe('Housing');
  });

  it('posts a new expense with a category name', async () => {
    const fetch = vi.fn(async () => json(dto, 201));
    await expensesApi({ fetch }).create({
      categoryName: 'Housing',
      name: 'Rent',
      amount: '1400',
      currency: 'EUR',
      period: 'monthly',
      isEssential: true,
      activeFrom: '2026-01-01',
    });
    const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/expenses');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body)).categoryName).toBe('Housing');
  });

  it('rejects a malformed body', async () => {
    const fetch = vi.fn(async () => json([{ id: 'nope' }]));
    await expect(expensesApi({ fetch }).list()).rejects.toThrow();
  });
});

it('moves only the selected expense versions in one request and versions category edits', async () => {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/expenses/move') return json([{ ...dto, version: '3' }], 201);
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    return json({ id: dto.categoryId, name: 'New', sortOrder: 0, version: '2', icon: null });
  });
  const api = expensesApi({ fetch });
  const input = { items: [{ id: dto.id, version: '1' }], newCategory: 'New' };
  expect(await api.move(input, 'intent')).toMatchObject([{ version: '3' }]);
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual(input);
  await api.editCategory(dto.categoryId, { name: 'New' }, '1');
  await api.deleteCategory(dto.categoryId, '2');
  expect(
    fetch.mock.calls.slice(1).map(([, init]) => new Headers(init?.headers).get('record-version')),
  ).toEqual(['1', '2']);
});
