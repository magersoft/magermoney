import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import QuickActions from '../src/app/QuickActions.vue';
import ru from '../src/locales/ru.json';
import { sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

/*
 * One rule for the four kinds (Q-6): the button can always be pressed, and a
 * press on an empty form marks every field that has to be filled in, moves the cursor
 * to the first one and sends nothing.
 */
const USD = '33333333-3333-4333-8333-333333333333';
const EUR = '44444444-4444-4444-8444-444444444444';
let writes: string[];
let wrapper: VueWrapper;

beforeEach(async () => {
  writes = [];
  const mounted = await mountAt(
    QuickActions,
    '/',
    apiOf((path, init) => {
      if (init?.method && init.method !== 'GET') {
        writes.push(`${init.method} ${path}`);
        return json({ code: 'validation_failed', message: '' }, 422);
      }
      if (path === '/accounts') return json([acc(USD, 'USD'), acc(EUR, 'EUR')]);
      if (path === '/income-sources') return json([sourceDto]);
      return undefined;
    }),
    { props: { open: true } },
  );
  wrapper = mounted.wrapper as unknown as VueWrapper;
  await flushPromises();
});
afterEach(() => wrapper.unmount());

const body = () => new DOMWrapper(document.body);
const amount = () => body().get('[data-slot="quick-action-amount"]');
async function go(kind: string) {
  await body().get(`[data-testid="segment-${kind}"]`).trigger('click');
  await vi.waitFor(() => expect(body().find(`[data-testid="${kind}-form"]`).exists()).toBe(true));
  await flushPromises();
}
async function press() {
  const button = body().get<HTMLButtonElement>('[data-slot="quick-action-confirm"]');
  expect(button.element.disabled).toBe(false);
  await button.trigger('click');
  await flushPromises();
}
/** Every message a field of the sheet shows. */
const told = () =>
  body()
    .findAll('[data-slot="quick-action-sheet"] [data-slot="field-row-error"]')
    .map((e) => e.text());
const marked = () =>
  body().findAll('[data-slot="quick-action-sheet"] [aria-invalid="true"]').length;

describe('a press on an empty quick form', () => {
  it.each([
    ['balance', [ru.accounts.balance.accountRequired]],
    ['transfer', [ru.transfers.fromRequired, ru.transfers.toRequired, ru.form.amountRequired]],
    ['inflow', [ru.form.amountRequired]],
    [
      'expense',
      [
        ru.expenses.form.amountRequired,
        ru.expenses.form.nameRequired,
        ru.expenses.form.categoryRequired,
      ],
    ],
  ])('marks all that %s needs and sends nothing', async (kind, messages) => {
    await go(kind);
    expect(told()).toEqual([]);
    expect(marked()).toBe(0);
    await press();
    expect(told()).toEqual(messages);
    expect(marked()).toBe(messages.length);
    expect(document.activeElement).toBe(body().get('[aria-invalid="true"]').element);
    expect(writes).toEqual([]);
  });

  it('marks a new source with no name too', async () => {
    await go('inflow');
    await body().get('[data-testid="inflow-source"] select').setValue('__new__');
    await press();
    expect(told()).toEqual([ru.form.amountRequired, ru.inflows.newNameRequired]);
    expect(writes).toEqual([]);
  });

  it('marks what arrived on an account in another currency', async () => {
    await go('transfer');
    await body().get('[data-testid="transfer-from"] select').setValue(USD);
    await body().get('[data-testid="transfer-to"] select').setValue(EUR);
    await press();
    expect(told()).toEqual([ru.form.amountRequired, ru.transfers.receivedRequired]);
    expect(writes).toEqual([]);
  });

  it.each(['transfer', 'inflow'])('does not take a zero for an amount: %s', async (kind) => {
    await go(kind);
    await amount().get('input').setValue('0,00');
    await press();
    expect(amount().text()).toContain(ru.form.amountPositive);
    expect(writes).toEqual([]);
  });

  it('asks only for an account until there is one, then checks the revealed amount on save', async () => {
    await press();
    expect(told()).toEqual([ru.accounts.balance.accountRequired]);
    await body().get(`[data-testid="balance-pick-${USD}"]`).trigger('click');
    expect(told()).toEqual([]);
    await press();
    expect(told()).toEqual([ru.accounts.balance.amountRequired]);
    await amount().get('input').setValue('10');
    expect(told()).toEqual([]);
  });
});

/** «Записать ужин»: there are no one-off purchases here (ADR 0019), and the form has to say so (Q-2). */
describe('the expense in the "+"', () => {
  it('is called a regular one everywhere before it is saved', async () => {
    /* In the row there is room for one word; a screen reader has the whole name there too. */
    const segment = body().get('[data-testid="segment-expense"]');
    expect(segment.text()).toBe('Расход');
    expect(segment.attributes('aria-label')).toBe('Регулярный расход');
    await go('expense');
    const sheet = body().get('[data-testid="expense-form"]');
    expect(sheet.get('h2').text()).toBe('Новый регулярный расход');
    expect(body().get('[data-slot="quick-action-confirm"]').text()).toBe(
      'Создать регулярный расход',
    );
  });

  it('says where a dinner goes, in the words a screen reader hears on opening', async () => {
    await go('expense');
    const sheet = body().get('[data-testid="expense-form"]');
    const lead = document.getElementById(sheet.attributes('aria-describedby')!);
    expect(lead?.textContent?.trim()).toBe(ru.expenses.form.quickLead);
    expect(lead?.textContent).toMatch(/^Регулярный расход/);
    expect(lead?.textContent).toMatch(/разовые покупки/);
    expect(lead?.textContent).toMatch(/остаток/);
  });
});
