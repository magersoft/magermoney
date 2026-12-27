import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import type { Component } from 'vue';
import ru from '../src/locales/ru.json';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';

/**
 * What a record points at is known from the record, and its name comes with a
 * list of its own. The list may be late, or not come at all: a press before it
 * must neither be lost in silence nor write something the person did not mean.
 */

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { ...actual, useToast: () => ({ toast }) };
});

const ID = '11111111-1111-4111-8111-111111111111';
const HOME = '22222222-2222-4222-8222-222222222222';

const page = () => new DOMWrapper(document.body);
const input = (id: string) => page().get(`[data-testid="${id}"] input`);
const settle = async () => {
  for (let i = 0; i < 6; i++) await flushPromises();
};

let mounted: VueWrapper | undefined;
beforeEach(() => resetDisplayCurrency());
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  document.body.innerHTML = '';
});

/** The screen over a server whose answer to `late` waits for `arrive`. */
async function open(
  screen: Component,
  at: string,
  late: string,
  rows: Record<string, unknown>,
  props: Record<string, unknown> = {},
) {
  let arrive!: (response: Response) => void;
  const waiting = new Promise<Response>((resolve) => (arrive = resolve));
  const writes: [string, unknown][] = [];
  const { wrapper, router } = await mountAt(
    screen,
    at,
    apiOf((path, init) => {
      if (init?.method && init.method !== 'GET') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        writes.push([`${init.method} ${path}`, body]);
        return json({ ...(Object.values(rows)[0] as object[])[0], ...body });
      }
      if (path === late) return waiting;
      return path in rows ? json(rows[path]) : undefined;
    }),
    { props },
  );
  mounted = wrapper as VueWrapper;
  await settle();
  return {
    router,
    writes,
    arrives: async (list: unknown, status = 200) => {
      arrive(json(list, status));
      await settle();
    },
  };
}

describe('an expense whose categories are late', () => {
  const expense = {
    id: ID,
    categoryId: HOME,
    name: 'Аренда',
    amount: '1400',
    currency: 'EUR',
    period: 'monthly',
    billingDay: null,
    billingMonth: null,
    isEssential: false,
    activeFrom: '2026-01-01',
    activeTo: null,
  };
  const home = { id: HOME, name: 'Жильё', icon: null, color: null, sortOrder: 0, archivedAt: null };
  const edit = () =>
    open(ExpenseFormPage, `/plan/expenses/${ID}/edit`, '/expense-categories', {
      '/expenses': [expense],
    });
  const save = async () => {
    await page().get('[data-testid="expense-form"]').trigger('submit');
    await settle();
  };
  const category = () => input('expense-category').element as HTMLInputElement;

  it('is saved by a press before they are here, and keeps the category it has', async () => {
    const { router, writes, arrives } = await edit();
    await input('expense-amount').setValue('1500');
    await save();
    expect(writes).toEqual([[`PATCH /expenses/${ID}`, { amount: '1500', currency: 'EUR' }]]);
    expect(router.currentRoute.value.name).toBe('plan');
    await arrives([home]);
  });

  it('is saved when they do not come at all', async () => {
    const { writes, arrives } = await edit();
    await arrives({ code: 'internal' }, 500);
    await input('expense-name').setValue('Квартира');
    await input('expense-active-from').setValue('2026-02-01');
    await save();
    expect(writes).toEqual([
      [`PATCH /expenses/${ID}`, { name: 'Квартира', activeFrom: '2026-02-01' }],
    ]);
  });

  it('is saved when its category is not among them', async () => {
    const { writes, arrives } = await edit();
    await arrives([]);
    await input('expense-name').setValue('Квартира');
    await save();
    expect(writes).toEqual([[`PATCH /expenses/${ID}`, { name: 'Квартира' }]]);
  });

  it('says that the category stays until its name is here', async () => {
    const { arrives } = await edit();
    expect(category().value).toBe('');
    expect(category().placeholder).toBe(ru.expenses.form.categoryKept);
    await arrives([home]);
    expect(category().value).toBe('Жильё');
    expect(category().placeholder).toBe(ru.expenses.form.categoryHint);
  });

  it('still asks for a category the person has wiped', async () => {
    const { writes, arrives } = await edit();
    await arrives([home]);
    await input('expense-category').setValue('');
    expect(category().placeholder).toBe(ru.expenses.form.categoryHint);
    await save();
    expect(writes).toEqual([]);
    expect(page().text()).toContain(ru.expenses.form.categoryRequired);
  });

  it('sends the one typed meanwhile by its name', async () => {
    const { writes, arrives } = await edit();
    await input('expense-category').setValue('Дача');
    await save();
    await arrives([home]);
    expect(writes).toEqual([[`PATCH /expenses/${ID}`, { categoryName: 'Дача' }]]);
  });
});
