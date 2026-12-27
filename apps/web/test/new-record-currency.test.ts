import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import type { Component } from 'vue';
import ru from '../src/locales/ru.json';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseSheet from '../src/modules/expenses/ui/ExpenseSheet.vue';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import ManualRateSheet from '../src/modules/rates/ui/ManualRateSheet.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { pickCurrency } from './fixtures/currency-picker.js';
import { apiOf, cur, json, mountAt, profile } from './fixtures/income-mount.js';

/**
 * The currency a new record begins in, in the places that are not a form of an
 * entity: the sheets, the budget wizard and the manual rate. The forms are
 * asked the same in `entity-forms.test.ts`.
 */

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { ...actual, useToast: () => ({ toast }) };
});

const page = () => new DOMWrapper(document.body);
const at = (id: string) => page().get(`[data-testid="${id}"]`);
const settle = async () => {
  for (let i = 0; i < 6; i++) await flushPromises();
};
const press = async (id: string) => {
  await at(id).trigger('click');
  await settle();
};

interface Place {
  what: string;
  screen: Component;
  at?: string;
  props?: Record<string, unknown>;
  currency: string;
  /** From opening to the place where the currency is. */
  reach?: () => Promise<void>;
  /** Writes an amount in that currency. */
  amount: () => Promise<void>;
  /** Back to where the currency is shown after that. */
  back?: () => Promise<void>;
  /** Fills in the rest and sends; the currency as the server gets it. */
  send: () => Promise<void>;
  sent: string;
  key: string;
}

const amountOnTop = () =>
  page().get('[data-slot="quick-action-amount"] input').setValue('5') as Promise<void>;
const PLACES: Place[] = [
  {
    what: 'the expense sheet',
    screen: ExpenseSheet,
    props: { open: true },
    currency: 'expense-currency',
    amount: amountOnTop,
    send: async () => {
      await at('expense-name').get('input').setValue('Ужин');
      await at('expense-category').get('input').setValue('Еда');
      await amountOnTop();
      await page().get('[data-slot="quick-action-confirm"]').trigger('click');
    },
    sent: '/expenses',
    key: 'currency',
  },
  {
    what: 'a new source in the inflow sheet',
    screen: InflowSheet,
    props: { open: true },
    currency: 'inflow-new-currency',
    amount: amountOnTop,
    send: async () => {
      await at('inflow-new-name').get('input').setValue('Подарок');
      await amountOnTop();
      await page().get('[data-slot="quick-action-confirm"]').trigger('click');
    },
    sent: '/income-sources',
    key: 'currency',
  },
  {
    what: 'the budget wizard',
    screen: BudgetFormPage,
    at: '/plan/budgets/new',
    currency: 'budget-currency',
    reach: () => press('budget-next'),
    amount: async () => {
      await press('budget-next');
      await press('budget-chip-groceries');
      await press('budget-next');
      await at('budget-limit-groceries').get('input').setValue('300');
    },
    back: async () => {
      await press('budget-back');
      await press('budget-back');
    },
    send: async () => {
      await press('budget-next');
      await press('budget-chip-groceries');
      await press('budget-next');
      await at('budget-limit-groceries').get('input').setValue('300');
      await press('budget-next');
      await press('budget-next');
    },
    sent: '/budgets',
    key: 'currency',
  },
  {
    what: 'a manual rate',
    screen: ManualRateSheet,
    props: { open: true },
    currency: 'manual-base',
    amount: () => at('manual-value').setValue('5') as Promise<void>,
    send: async () => {
      await at('manual-value').setValue('5');
      await at('manual-save').element.closest('form')!.dispatchEvent(new Event('submit'));
    },
    sent: '/rates/manual',
    key: 'base',
  },
];

let mounted: VueWrapper | undefined;
beforeEach(() => resetDisplayCurrency());
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  document.body.innerHTML = '';
});

describe.each(PLACES)('the currency $what begins in', (place) => {
  const shown = () => at(place.currency).get('[data-testid="currency-value"]').text();
  async function open(list = ['USD', 'EUR', 'RUB']) {
    let main = '';
    let arrive = () => {};
    const waiting = new Promise<void>((resolve) => (arrive = resolve));
    const writes: [string, Record<string, unknown>][] = [];
    const rest = apiOf((path, init) => {
      if (path === '/me/currencies') return json(list.map(cur));
      if (!init?.method || init.method === 'GET') return undefined;
      writes.push([path, JSON.parse(String(init.body)) as Record<string, unknown>]);
      return json({}, 500);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { wrapper } = await mountAt(
      place.screen,
      place.at ?? '/',
      async (path, init) => {
        if (path !== '/me') return rest(path, init);
        await waiting;
        return json({
          ...profile,
          defaultCurrency: main,
          reportingCurrencies: ['EUR', 'USD', 'RUB'],
        });
      },
      { props: place.props } as Record<string, unknown>,
      false,
      client,
    );
    mounted = wrapper as VueWrapper;
    await settle();
    await place.reach?.();
    return {
      writes,
      reopen: async () => {
        await wrapper.setProps({ open: false } as object);
        await settle();
        await wrapper.setProps({ open: true } as object);
        await settle();
      },
      profileSays: async (code: string) => {
        main = code;
        arrive();
        await client.invalidateQueries({ queryKey: ['me'] });
        await settle();
      },
    };
  }

  it('is the main one, whatever the amounts are shown in', async () => {
    localStorage.setItem('displayCurrency', 'USD');
    const { profileSays, writes } = await open();
    await profileSays('RUB');
    expect(shown()).toBe('RUB');
    await place.send();
    await settle();
    expect(writes).toEqual([[place.sent, expect.objectContaining({ [place.key]: 'RUB' })]]);
  });

  it('is the first of the list where the main one is not on it', async () => {
    const { profileSays } = await open(['GEL', 'USD']);
    await profileSays('EUR');
    expect(shown()).toBe('GEL');
  });

  it('is none until the profile says which, and none is never sent', async () => {
    const { profileSays, writes } = await open();
    expect(shown()).toBe(ru.currencySelect.placeholder);
    if (place.at) {
      /* The wizard does not go on from a step with nothing in it. */
      expect(at('budget-next').attributes('disabled')).toBeDefined();
    } else {
      await place.send();
      await settle();
      if (place.currency === 'expense-currency')
        expect(at('expense-form').text()).toContain(ru.form.currencyRequired);
    }
    expect(writes).toEqual([]);
    await profileSays('EUR');
    expect(shown()).toBe('EUR');
  });

  it('follows the profile until a person has picked one, the same one too', async () => {
    const { profileSays } = await open();
    await profileSays('EUR');
    await profileSays('RUB');
    expect(shown()).toBe('RUB');
    await pickCurrency(at(place.currency).element, 'RUB');
    await profileSays('EUR');
    expect(shown()).toBe('RUB');
  });

  it('does not change under an amount', async () => {
    const { profileSays } = await open();
    await profileSays('EUR');
    await place.amount();
    await profileSays('RUB');
    await place.back?.();
    expect(shown()).toBe('EUR');
  });

  if (['inflow-new-currency', 'manual-base'].includes(place.currency))
    it('is the main one again the next time it opens', async () => {
      const { profileSays, reopen } = await open();
      await profileSays('EUR');
      await pickCurrency(at(place.currency).element, 'RUB');
      await place.amount();
      await reopen();
      expect(shown()).toBe('EUR');
    });
});
