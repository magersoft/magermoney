import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, type Component } from 'vue';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { leaks } from '@magermoney/ui/test/leaks';
import ru from '../src/locales/ru.json';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseSheet from '../src/modules/expenses/ui/ExpenseSheet.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import IncomeSourceFormPage from '../src/modules/income/ui/IncomeSourceFormPage.vue';
import IncomeSourcePage from '../src/modules/income/ui/IncomeSourcePage.vue';
import PlanPage from '../src/modules/plan/ui/PlanPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { inflowDto, sourceDto } from './fixtures/income.js';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';
import { amountsSwitch, screen, stillClock } from './fixtures/hidden-amounts.js';
import { novemberClosed } from './fixtures/snapshots.js';

/**
 * TASK-118: the Plan and its forms while amounts are hidden. What gives an
 * amount away without printing it (an order, a share, a status, an empty field)
 * is caught by drawing one screen for two sets of amounts: hidden, both have to
 * come out the same.
 */
const uuid = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const [HOME, FUN] = [uuid(1), uuid(2)];
const RENT = uuid(3);
const FOOD = uuid(4);
const SOURCE = `/plan/income/${sourceDto.id}`;

/** One plan, told twice: what is large in one is small, or nothing, in the other. */
function plan(first: string, second: string, tax: string) {
  const expense = (id: string, name: string, categoryId: string, amount: string, over = {}) => ({
    id,
    categoryId,
    name,
    amount,
    currency: 'EUR',
    period: 'monthly',
    billingDay: 5,
    billingMonth: null,
    isEssential: false,
    activeFrom: '2020-01-01',
    activeTo: null,
    ...over,
  });
  const budget = (id: string, name: string, monthlyLimit: string, over = {}) => ({
    id,
    name,
    icon: null,
    monthlyLimit,
    currency: 'USD',
    activeFrom: '2020-01-01',
    activeTo: null,
    ...over,
  });
  const source = (id: string, name: string, grossAmount: string, over = {}) => ({
    ...sourceDto,
    id,
    name,
    grossAmount,
    taxRate: tax,
    netMonthly: grossAmount,
    ...over,
  });
  const ended = { activeTo: '2021-01-01' };
  const later = { activeFrom: '2099-01-01' };
  return {
    '/income-sources': [
      source(sourceDto.id, 'Salary', first),
      source(uuid(5), 'Letting', second, { isPrimary: false }),
      source(uuid(6), 'Old job', first, { isPrimary: false, ...ended }),
      source(uuid(7), 'New job', second, { isPrimary: false, ...later }),
      source(uuid(8), 'Beside', second, { isPrimary: false, separate: true }),
    ],
    '/inflows': [{ ...inflowDto, amount: first, note: `Пришло ${first}` }],
    '/expense-categories': [
      { id: HOME, name: 'Home', icon: null, sortOrder: 0 },
      { id: FUN, name: 'Fun', icon: null, sortOrder: 1 },
    ],
    '/expenses': [
      expense(RENT, 'Rent', HOME, first, { isEssential: true }),
      expense(uuid(7), 'Cinema', FUN, second, { period: 'yearly', billingMonth: 4 }),
      expense(uuid(8), 'Old rent', HOME, second, ended),
      expense(uuid(9), 'New rent', HOME, first, later),
    ],
    '/budgets': [
      budget(FOOD, 'Food', first),
      budget(uuid(5), 'Taxi', second),
      budget(uuid(6), 'Old', first, ended),
      budget(uuid(7), 'Holiday', second, later),
      budget(uuid(8), 'Camp', first, later),
    ],
  } as Record<string, unknown>;
}
const LONG = '7654321.09';
/** The same, and what is left of it as a source's net: 15 % of tax and 10 % of commission off. */
const KNOWN = [LONG, '5855555.63'];
const richer = plan(LONG, '12.5', '0.15');
const poorer = plan('12.5', LONG, '0');
/** An irregular source may bring nothing at all, and that is an amount too. */
const nothing = plan('0', '0', '0');

let w: VueWrapper | undefined;
let writes: string[];
let asked: number;
const ask = () => void asked++;
type Locale = 'ru' | 'en';

async function open(
  component: Component,
  at: string,
  data: Record<string, unknown> = richer,
  locale: Locale = 'ru',
) {
  resetDisplayCurrency();
  const api = apiOf((path, init) => {
    if (init?.method && init.method !== 'GET') {
      writes.push(`${init.method} ${path}`);
      return json({ code: 'refused' }, 500);
    }
    const body = data[path.split('?')[0]!];
    return body ? json(body) : undefined;
  });
  const opened = await mountAt(component, at, api, {}, true, undefined, locale);
  w = opened.wrapper;
  await flushPromises();
  return opened.router;
}
function close() {
  w?.unmount();
  w = undefined;
  document.body.innerHTML = '';
}
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function press(target: string | HTMLElement) {
  const el = typeof target === 'string' ? find(target) : target;
  if (!el) throw new Error(`No ${String(target)}`);
  el.click();
  await flushPromises();
}
async function type(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await flushPromises();
}
const confirm = () =>
  document.querySelector<HTMLButtonElement>('[data-slot=quick-action-confirm]')!;

beforeEach(() => {
  writes = [];
  asked = 0;
});
afterEach(() => {
  close();
  width(1024);
  vi.restoreAllMocks();
});

const disclose = async (...ids: string[]) => {
  for (const id of ids) await press(id);
};
/** happy-dom is a wide window until it is told otherwise. */
const width = (px: number) =>
  (
    window as unknown as { happyDOM: { setViewport(v: { width: number }): void } }
  ).happyDOM.setViewport({ width: px });
/** The line of the categories opens on a phone; beside the list it stands open. */
const SCREENS: [string, Component, string, (() => Promise<void>)?, number?][] = [
  ['the income', PlanPage, '/plan', () => disclose('income-ended-toggle')],
  ['the table of the income', PlanPage, '/plan', () => disclose('income-table-toggle')],
  [
    'the table of the income together',
    PlanPage,
    '/plan',
    () => disclose('income-table-toggle', 'segment-together'),
  ],
  ['the expenses', PlanPage, '/plan?tab=expenses', () => disclose('expenses-ended-toggle')],
  [
    'the expenses on a phone',
    PlanPage,
    '/plan?tab=expenses',
    () => press(`expenses-fold-${FUN}`),
    390,
  ],
  [
    'the expenses of one category',
    PlanPage,
    '/plan?tab=expenses',
    async () => {
      await press(`expenses-share-${FUN}`);
    },
    390,
  ],
  ['the budgets', PlanPage, '/plan?tab=budgets', () => disclose('budgets-ended-toggle')],
  ['one source with its receipts', IncomeSourcePage, SOURCE],
  ['the form of a source', IncomeSourceFormPage, `${SOURCE}/edit`],
  ['the form of an expense', ExpenseFormPage, `/plan/expenses/${RENT}/edit`],
  ['the form of a budget', BudgetFormPage, `/plan/budgets/${FOOD}/edit`],
];

describe.each(['ru', 'en'] as const)('the Plan while amounts are hidden (%s)', (locale) => {
  beforeEach(() => stillClock());

  it.each(SCREENS)(
    '%s is one page whatever the amounts are',
    async (_, component, at, then, px) => {
      if (px) width(px);
      const read = async (data: Record<string, unknown>) => {
        await open(component, at, data, locale);
        await then?.();
        const seen = { screen: screen(), found: leaks(document, KNOWN) };
        close();
        return seen;
      };
      amountsSwitch(false);
      const shown = await read(richer);
      expect(shown.found).not.toEqual([]);
      expect((await read(poorer)).screen).not.toBe(shown.screen);

      amountsSwitch(true);
      const hidden = await read(richer);
      expect(hidden.found).toEqual([]);
      expect(hidden.screen).toContain('••••');
      expect((await read(poorer)).screen).toBe(hidden.screen);
      expect((await read(nothing)).screen).toBe(hidden.screen);
    },
  );

  it('does not say that there is no income, nor why, by a line that comes or goes', async () => {
    const waiting = (gross: string, activeFrom: string) => ({
      ...richer,
      '/snapshots': [{ ...novemberClosed, takenOn: '2021-01-01' }],
      '/income-sources': [
        { ...sourceDto, grossAmount: gross, activeFrom: '2020-01-01' },
        { ...sourceDto, id: uuid(5), isPrimary: false, grossAmount: '100', activeFrom },
      ],
    });
    const read = async (gross: string) => {
      await open(PlanPage, '/plan?tab=expenses', waiting(gross, '2099-01-01'), locale);
      const seen = find('plan-remainder')!.outerHTML;
      close();
      return seen;
    };
    amountsSwitch(false);
    expect(await read('0')).not.toContain('plan-remainder-long');
    expect(await read('500')).toContain('plan-remainder-long');
    amountsSwitch(true);
    const hidden = await read('0');
    expect(hidden).toContain('plan-remainder-long');
    expect(await read('500')).toBe(hidden);
  });

  it('keeps the names, the days and the counts, and stays hidden from one segment to the next', async () => {
    amountsSwitch(true);
    const router = await open(PlanPage, '/plan', richer, locale);
    const text = () => document.body.textContent!.replace(/\s/g, ' ');
    expect(text()).toContain('Salary');
    expect(text()).toContain('10, 25');
    for (const [tab, names] of [
      ['expenses', ['Home', 'Rent', 'Cinema']],
      ['budgets', ['Food', 'Taxi']],
      ['income', ['Letting']],
    ] as const) {
      await press(document.querySelector<HTMLElement>(`[data-value="${tab}"]`)!);
      expect(router.currentRoute.value.query.tab).toBe(tab);
      for (const name of names) expect(text()).toContain(name);
      expect(leaks(document, KNOWN)).toEqual([]);
    }
  });
});

describe('a form of the Plan that is hidden while it is open', () => {
  it('takes back the net it had worked out, and an empty gross reads the same', async () => {
    const hidden = amountsSwitch(false);
    await open(IncomeSourceFormPage, `${SOURCE}/edit`);
    expect(find('source-net')!.textContent).toMatch(/\d/);
    hidden.value = true;
    await flushPromises();
    const filled = find('source-net')!.outerHTML;
    expect(filled).toContain('••••');
    close();
    await open(IncomeSourceFormPage, '/plan/income/new');
    /* A new source opens in the profile's euros, the edited one is in dollars. */
    expect(find('source-net')!.outerHTML.replace('€', '$')).toBe(filled);
  });

  /** The same expense in its two places: the screen of the plan and the sheet of the «+». */
  const EXPENSES: [string, Component, () => HTMLButtonElement, string][] = [
    [
      'the screen',
      ExpenseFormPage,
      () => find('form-submit') as HTMLButtonElement,
      '[data-testid=expense-amount]',
    ],
    [
      'the sheet',
      defineComponent(() => () => h(ExpenseSheet, { open: true })),
      confirm,
      '[data-slot=quick-action-sheet]',
    ],
  ];
  it.each(EXPENSES)(
    'does not say of a hidden expense that its amount is missing — %s',
    async (_, component, save, around) => {
      const hidden = amountsSwitch(false);
      await open(component, '/plan/expenses/new');
      await press(save());
      const said = () => document.querySelector(around)!.textContent;
      expect(said()).toContain(ru.expenses.form.amountRequired);
      hidden.value = true;
      await flushPromises();
      expect(said()).not.toContain(ru.expenses.form.amountRequired);
      expect(document.querySelector(`${around}[data-invalid]`)).toBeNull();
    },
  );

  it.each(EXPENSES)(
    'does not tell of a hidden expense that its amount cannot be read — %s',
    async (_, component, save, around) => {
      const hidden = amountsSwitch(false, ask);
      await open(component, '/plan/expenses/new');
      await type('[data-slot=money-input]', '1,2,3');
      hidden.value = true;
      await flushPromises();
      expect(save().disabled).toBe(false);
      expect(document.querySelector(around)!.textContent).not.toContain('Проверьте сумму');
      expect(document.querySelector(`${around}[data-invalid]`)).toBeNull();
      await press(save());
      expect(asked).toBe(1);
      expect(writes).toEqual([]);
    },
  );

  it('does not tell of a hidden budget that it has no limit', async () => {
    const hidden = amountsSwitch(false, ask);
    await open(BudgetFormPage, `/plan/budgets/${FOOD}/edit`);
    const save = () => find('form-submit') as HTMLButtonElement;
    await type('[data-testid=budget-limit] input', '');
    await press(save());
    expect(find('budget-limit')!.dataset.invalid).toBe('true');
    hidden.value = true;
    await flushPromises();
    expect(find('budget-limit')!.dataset.invalid).toBeUndefined();
    expect(find('budget-limit')!.textContent).not.toContain(ru.budgets.form.limitRequired);
    expect(save().disabled).toBe(false);
    await press(save());
    expect(asked).toBe(1);
    expect(writes).toEqual([]);
  });
});

describe('what the Plan writes', () => {
  /** What each action is behind, and the button that finishes it when there is a question in between. */
  const ACTIONS: [string, Component, string, string, string?][] = [
    ['ends a source', IncomeSourcePage, SOURCE, 'source-end'],
    ['deletes a source', IncomeSourcePage, SOURCE, 'source-delete', 'source-delete-confirm'],
    ['ends an expense', ExpenseFormPage, `/plan/expenses/${RENT}/edit`, 'expense-end'],
    [
      'deletes an expense',
      ExpenseFormPage,
      `/plan/expenses/${RENT}/edit`,
      'expense-delete',
      'expense-delete-confirm',
    ],
    ['ends a budget', BudgetFormPage, `/plan/budgets/${FOOD}/edit`, 'budget-end'],
    [
      'deletes a budget',
      BudgetFormPage,
      `/plan/budgets/${FOOD}/edit`,
      'budget-delete',
      'budget-delete-confirm',
    ],
  ];
  it.each(ACTIONS)('%s only once the amounts are shown', async (_, component, at, act, yes) => {
    const hidden = amountsSwitch(true, ask);
    /* A source that has paid is not offered to be deleted at all. */
    await open(component, at, act === 'source-delete' ? { ...richer, '/inflows': [] } : richer);
    await press(act);
    expect(asked).toBe(1);
    if (yes) {
      expect(find(yes)).toBeNull();
      /* Hidden while the question is open: the answer to it writes nothing either. */
      hidden.value = false;
      await press(act);
      hidden.value = true;
      await press(yes);
      expect(asked).toBe(2);
    }
    expect(writes).toEqual([]);

    hidden.value = false;
    await press(act);
    if (yes) await press(yes);
    expect(writes).toHaveLength(1);
  });

  it('writes a new budget only once its limit is shown, and says nothing of a missing one', async () => {
    const hidden = amountsSwitch(false, ask);
    await open(BudgetFormPage, '/plan/budgets/new');
    await press('budget-chip-groceries');
    await type('[data-testid=budget-limit] input', '7654321');

    hidden.value = true;
    await flushPromises();
    expect(leaks(document, ['7654321'])).toEqual([]);
    /* A field drawn anew has new ids, and nothing else. */
    const page = () => document.querySelector('form')!.innerHTML.replace(/\bv-\d+/g, 'v');
    const filled = page();
    await press('form-submit');
    expect(asked).toBe(1);
    expect(writes).toEqual([]);

    /* With no limit at all the page is the same: that it is missing is a fact about it. */
    hidden.value = false;
    await flushPromises();
    await type('[data-testid=budget-limit] input', '');
    hidden.value = true;
    await flushPromises();
    expect(page()).toBe(filled);
    await press('form-submit');
    expect(asked).toBe(2);
    expect(find('budget-limit')!.textContent).not.toContain(ru.budgets.form.limitRequired);
    expect(writes).toEqual([]);

    hidden.value = false;
    await flushPromises();
    await type('[data-testid=budget-limit] input', '80');
    await press('form-submit');
    expect(writes).toHaveLength(1);
  });
});
