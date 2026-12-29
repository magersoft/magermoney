import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import type { Component } from 'vue';
import { todayIso } from '../src/shared/dates/today.js';
import ru from '../src/locales/ru.json';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import { inflowDto, SOURCE_ID, sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { typedBody } from './fixtures/typed-body.js';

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
        const body = typedBody(init.body);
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
    /* The amount goes with what it is typed for; of the category nothing is said. */
    expect(writes).toEqual([
      [`PATCH /expenses/${ID}`, { amount: '1500', currency: 'EUR', period: 'monthly' }],
    ]);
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

  /* The new one has to be there for the next expense, which is written at once. */
  it.each([
    ['again after a new one', 'expense-category', 'Дача', 1],
    ['once when only the name changed', 'expense-name', 'Квартира', 0],
  ])('reads the categories %s', async (_what, field, typed, more) => {
    const reads: string[] = [];
    const { wrapper } = await mountAt(
      ExpenseFormPage,
      `/plan/expenses/${ID}/edit`,
      apiOf((path, init) => {
        if (init?.method === 'PATCH')
          return json({ ...expense, ...(JSON.parse(String(init.body)) as object) });
        reads.push(path);
        if (path === '/expenses') return json([expense]);
        return path === '/expense-categories' ? json([home]) : undefined;
      }),
    );
    mounted = wrapper as VueWrapper;
    await settle();
    const asked = () => reads.filter((path) => path === '/expense-categories').length;
    const before = asked();
    await input(field).setValue(typed);
    await save();
    expect(asked()).toBe(before + more);
  });

  it('sends the one typed meanwhile by its name', async () => {
    const { writes, arrives } = await edit();
    await input('expense-category').setValue('Дача');
    await save();
    await arrives([home]);
    expect(writes).toEqual([[`PATCH /expenses/${ID}`, { categoryName: 'Дача' }]]);
  });
});

/** The accounts say in which currency the money arrived, so nothing about it is sent without them. */
const USD = '33333333-3333-4333-8333-333333333333';
const EUR = '44444444-4444-4444-8444-444444444444';
const accounts = [acc(USD, 'USD'), acc(EUR, 'EUR')];
const amount = () => page().get('[data-slot="quick-action-amount"] input');
const confirm = () => page().get('[data-slot="quick-action-confirm"]');
const press = async () => {
  await confirm().trigger('click');
  await settle();
};
const held = () => (confirm().element as HTMLButtonElement).disabled;

describe('an inflow whose accounts are late', () => {
  const credited = { ...inflowDto, accountId: EUR, creditedAmount: '98' };
  const sheet = (props: Record<string, unknown>) =>
    open(
      InflowSheet,
      '/',
      '/accounts',
      { '/inflows': [credited], '/income-sources': [{ ...sourceDto, defaultAccountId: USD }] },
      { open: true, ...props },
    );

  it('waits for them with a new amount, and does not take the money off its account', async () => {
    const { writes, arrives } = await sheet({ inflow: credited });
    expect(held()).toBe(false);
    await amount().setValue('600');
    expect(held()).toBe(true);
    expect(page().text()).toContain(ru.form.accountsLate);
    await press();
    expect(writes).toEqual([]);

    await arrives(accounts);
    expect(held()).toBe(false);
    expect(page().text()).not.toContain(ru.form.accountsLate);
    await press();
    expect(writes).toEqual([
      [`PATCH /inflows/${inflowDto.id}`, { amount: '600', creditedAmount: '98' }],
    ]);
  });

  it('does not wait for them with a note', async () => {
    const { writes } = await sheet({ inflow: { ...credited, note: 'Старая' } });
    await page().get('#inflow-more-fields [data-slot="note-row"] input').setValue('Новая');
    await press();
    expect(writes).toEqual([[`PATCH /inflows/${inflowDto.id}`, { note: 'Новая' }]]);
  });

  it('does not wait for them when the money goes to no account', async () => {
    const { writes } = await sheet({ inflow: inflowDto });
    await amount().setValue('600');
    expect(held()).toBe(false);
    await press();
    expect(writes).toEqual([[`PATCH /inflows/${inflowDto.id}`, { amount: '600' }]]);
  });

  it('is not written past the usual account of its source', async () => {
    const { writes, arrives } = await sheet({ sourceId: SOURCE_ID });
    await amount().setValue('50');
    expect(held()).toBe(true);
    await press();
    expect(writes).toEqual([]);
    await arrives(accounts);
    await press();
    expect(writes).toEqual([
      [
        'POST /inflows',
        {
          incomeSourceId: SOURCE_ID,
          amount: '50',
          currency: 'USD',
          receivedOn: todayIso(),
          accountId: USD,
          note: null,
        },
      ],
    ]);
  });
});

describe('a transfer whose accounts are late', () => {
  const transfer = {
    id: ID,
    fromAccountId: USD,
    toAccountId: EUR,
    amountSent: '116',
    amountReceived: '98',
    fee: null,
    occurredAt: '2026-09-11T00:00:00.000Z',
    note: null,
  };
  const sheet = (props: Record<string, unknown>) =>
    open(TransferSheet, '/', '/accounts', { '/transfers': [transfer] }, { open: true, ...props });

  it('waits for them with a new amount, and does not write it as what arrived', async () => {
    const { writes, arrives } = await sheet({ transfer });
    expect(held()).toBe(false);
    await amount().setValue('120');
    expect(held()).toBe(true);
    expect(page().text()).toContain(ru.form.accountsLate);
    await press();
    expect(writes).toEqual([]);

    await arrives(accounts);
    await press();
    expect(writes).toEqual([[`PATCH /transfers/${ID}`, { amountSent: '120' }]]);
  });

  it('waits for them with a fee', async () => {
    const { writes } = await sheet({ transfer });
    await input('transfer-fee').setValue('1');
    expect(held()).toBe(true);
    await press();
    expect(writes).toEqual([]);
  });

  it('does not wait for them with a note', async () => {
    const { writes } = await sheet({ transfer });
    await page().get('[data-slot="note-row"] input').setValue('Новая');
    await press();
    expect(writes).toEqual([[`PATCH /transfers/${ID}`, { note: 'Новая' }]]);
  });

  it('waits for them when a refused one is sent again', async () => {
    const { writes, arrives } = await sheet({
      draft: { fromAccountId: USD, toAccountId: EUR, amountSent: '116', amountReceived: '98' },
    });
    expect(held()).toBe(true);
    await arrives(accounts);
    await press();
    expect(writes).toEqual([
      [
        'POST /transfers',
        {
          fromAccountId: USD,
          toAccountId: EUR,
          amountSent: '116',
          amountReceived: '98',
          note: null,
        },
      ],
    ]);
  });
});
