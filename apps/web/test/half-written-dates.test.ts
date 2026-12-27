import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { onlineManager } from '@tanstack/vue-query';
import type { Component } from 'vue';
import { finishWriting, halfWrite } from '@magermoney/ui/test/half-written';
import ru from '../src/locales/ru.json';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseSheet from '../src/modules/expenses/ui/ExpenseSheet.vue';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import { inflowDto, sourceDto, SOURCE_ID } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

/**
 * A date with a part missing reads as an empty one, and an operation sent
 * without its date would be put down to today. The forms of entities are in
 * `entity-forms.test.ts`; here are the sheets and the budget wizard.
 */

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast: vi.fn() }) };
});

const A = '33333333-3333-4333-8333-333333333333';
const B = '66666666-6666-4666-8666-666666666666';
const body = () => new DOMWrapper(document.body);
const row = (id: string) => body().get(`[data-testid="${id}"]`);
const input = (id: string) => row(id).get('input');
const settle = async () => {
  for (let i = 0; i < 5; i++) await flushPromises();
};

async function mounted(component: Component, props: Record<string, unknown>, at = '/') {
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  const { wrapper } = await mountAt(
    component,
    at,
    apiOf((path, init) => {
      if (init?.method && init.method !== 'GET') {
        writes.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
        return json({ error: { code: 'internal', message: '' } }, 500);
      }
      if (path === '/income-sources') return json([sourceDto]);
      if (path === '/accounts') return json([acc(A, 'USD'), acc(B, 'USD')]);
      return undefined;
    }),
    { props } as never,
  );
  await settle();
  return { wrapper, writes };
}

afterEach(() => {
  onlineManager.setOnline(true);
  document.body.innerHTML = '';
});

const sheets = [
  {
    name: 'a balance',
    component: RecordBalanceSheet,
    props: { open: true, accountId: A },
    date: 'balance-recorded-at',
    whole: '2026-09-10T10:00',
    sentAs: 'recordedAt',
    says: ru.form.dateTimeUnfinished,
  },
  {
    name: 'an inflow',
    component: InflowSheet,
    props: { open: true, sourceId: SOURCE_ID },
    date: 'inflow-date',
    whole: '2026-09-10',
    sentAs: 'receivedOn',
    says: ru.form.dateUnfinished,
  },
  {
    name: 'an inflow being corrected',
    component: InflowSheet,
    props: { open: true, inflow: inflowDto },
    date: 'inflow-date',
    whole: '2026-09-10',
    sentAs: 'receivedOn',
    says: ru.form.dateUnfinished,
  },
  {
    name: 'a transfer',
    component: TransferSheet,
    props: { open: true, fromAccountId: A },
    date: 'transfer-occurred-at',
    whole: '2026-09-10T10:00',
    sentAs: 'occurredAt',
    says: ru.form.dateTimeUnfinished,
    fill: () => row('transfer-to').get('select').setValue(B),
  },
];

describe.each(sheets)(
  'the date of $name',
  ({ component, props, date, whole, sentAs, says, fill }) => {
    const press = async () => {
      await body().get('[data-slot="quick-action-confirm"]').trigger('click');
      await settle();
    };
    const open = async () => {
      const opened = await mounted(component, props);
      await body().get('[data-slot="quick-action-amount"] input').setValue('120');
      await fill?.();
      return opened;
    };

    it('is not sent half written, and the field says why', async () => {
      const { wrapper, writes } = await open();
      halfWrite(input(date).element);
      await press();
      expect(writes).toEqual([]);
      expect(row(date).text()).toContain(says);
      expect(input(date).attributes('aria-invalid')).toBe('true');

      finishWriting(input(date).element, whole);
      await settle();
      await press();
      expect(writes).toHaveLength(1);
      expect(String(writes[0]!.body[sentAs])).toContain('2026-09-10');
      wrapper.unmount();
    });

    it('is asked for when it was emptied', async () => {
      const { wrapper, writes } = await open();
      await input(date).setValue('');
      await press();
      expect(writes).toEqual([]);
      expect(row(date).text()).toContain(ru.form.dateRequired);
      wrapper.unmount();
    });
  },
);

describe('the sheets that cannot wait for a connection', () => {
  const status = () => body().get('[data-slot="quick-action-footer"] [role="status"]');
  const confirm = () => body().get('[data-slot="quick-action-confirm"]');

  it('says so of an expense, keeping what was typed', async () => {
    const { wrapper } = await mounted(ExpenseSheet, { open: true });
    const amount = () => body().get('[data-slot="quick-action-amount"] input');
    await amount().setValue('120');
    onlineManager.setOnline(false);
    await settle();
    expect(status().text()).toBe(ru.form.offline);
    expect(confirm().attributes('disabled')).toBeDefined();
    expect(confirm().attributes('aria-describedby')).toBe(status().attributes('id'));
    expect((amount().element as HTMLInputElement).value).toBe('120');
    wrapper.unmount();
  });

  /* An inflow waits on the device; the source it would be from is what cannot. */
  it('says so of an inflow only while its source is a new one', async () => {
    const { wrapper } = await mounted(InflowSheet, { open: true, sourceId: SOURCE_ID });
    await body().get('[data-slot="quick-action-amount"] input').setValue('120');
    onlineManager.setOnline(false);
    await settle();
    expect(status().text()).toBe('');
    expect(confirm().attributes('disabled')).toBeUndefined();
    await row('inflow-source').get('select').setValue('__new__');
    await settle();
    expect(status().text()).toBe(ru.inflows.newSourceOffline);
    expect(confirm().attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });
});

describe('the budget wizard', () => {
  const next = async () => {
    await body().get('[data-testid="budget-next"]').trigger('click');
    await settle();
  };
  const step = (name: string) => body().find(`[data-testid="budget-step-${name}"]`).exists();

  it.each(['budget-active-from', 'budget-active-to'])(
    'does not go on from the period while %s is half written',
    async (date) => {
      const { wrapper } = await mounted(BudgetFormPage, {}, '/plan/budgets/new');
      halfWrite(input(date).element);
      await next();
      expect(step('period')).toBe(true);
      expect(row(date).text()).toContain(ru.form.dateUnfinished);
      finishWriting(input(date).element, '2030-01-01');
      await settle();
      await next();
      expect(step('period')).toBe(false);
      wrapper.unmount();
    },
  );

  it('says at the last step that it cannot be saved without a connection', async () => {
    const { wrapper, writes } = await mounted(BudgetFormPage, {}, '/plan/budgets/new');
    const why = () => body().get('[data-testid="budget-offline"]');
    const button = () => body().get('[data-testid="budget-next"]');
    onlineManager.setOnline(false);
    await next();
    await next();
    await body().get('[data-testid="budget-chip-groceries"]').trigger('click');
    await next();
    await body().get('[data-testid="budget-limit-groceries"] input').setValue('300');
    /* Until the last step there is nothing to send, and nothing to say. */
    expect(why().text()).toBe('');
    await next();
    expect(why().text()).toBe(ru.form.offline);
    expect(button().attributes('disabled')).toBeDefined();
    expect(button().attributes('aria-describedby')).toBe(why().attributes('id'));

    onlineManager.setOnline(true);
    await settle();
    await next();
    expect(writes.map((w) => w.path)).toEqual(['/budgets']);
    wrapper.unmount();
  });
});
