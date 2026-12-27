import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { bindAmountPrivacy } from '@magermoney/ui';
import { leaks } from '@magermoney/ui/test/leaks';
import QuickActions from '../src/app/QuickActions.vue';
import ru from '../src/locales/ru.json';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

/** What the "+" is opened for: a balance, written from any screen (Q-1). */
const DAILY = '11111111-1111-4111-8111-111111111111';
const CASH = '22222222-2222-4222-8222-222222222222';
const LARI = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-12-27T12:00:00.000Z');
const ACCOUNTS = [
  acc(CASH, 'USD', { name: 'Cash', balance: '900', balanceRecordedAt: '2026-11-12T10:00:00.000Z' }),
  acc(LARI, 'GEL', { name: 'Lari', balance: '1830', balanceRecordedAt: null }),
  acc(DAILY, 'EUR', {
    name: 'Daily',
    balance: '1048.9',
    balanceRecordedAt: '2026-12-26T10:00:00.000Z',
  }),
];

type Row = ReturnType<typeof acc>;
let sent: { path: string; body: Record<string, unknown> }[];
let accounts: () => Response;
let wrapper: VueWrapper;
const hidden = ref(false);
let unbind = () => {};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  sent = [];
  accounts = () => json(ACCOUNTS);
  hidden.value = false;
  unbind = bindAmountPrivacy({
    hidden: () => hidden.value,
    label: () => 'Сумма скрыта',
    reveal: () => 'Показать суммы',
    ask: () => {},
  });
});
afterEach(() => {
  wrapper.unmount();
  unbind();
  vi.useRealTimers();
});

const body = () => new DOMWrapper(document.body);
const amount = () =>
  body().get<HTMLInputElement>('[data-slot="quick-action-amount"] [data-slot="money-input"]');
const confirm = () => body().get<HTMLButtonElement>('[data-slot="quick-action-confirm"]');
const list = () => body().find('[data-testid="balance-account-list"]');
const names = () =>
  body()
    .findAll('[role="option"]')
    .map((o) => o.get('.text-base').text());

async function open(rows?: Row[]) {
  if (rows) accounts = () => json(rows);
  const mounted = await mountAt(
    QuickActions,
    '/',
    apiOf((path, init) => {
      if (init?.method === 'POST') {
        sent.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
        return json(
          {
            id: '99999999-9999-4999-8999-999999999999',
            accountId: DAILY,
            amount: '1',
            recordedAt: NOW.toISOString(),
            origin: 'manual',
            transferId: null,
            inflowId: null,
            note: null,
          },
          201,
        );
      }
      return path === '/accounts' ? accounts() : undefined;
    }),
    {
      props: {
        open: true,
        'onUpdate:open': (now: boolean) => void mounted.wrapper.setProps({ open: now }),
      },
    },
  );
  wrapper = mounted.wrapper as unknown as VueWrapper;
  await flushPromises();
}

describe('a balance from the "+"', () => {
  it('has the cursor in the amount, an account is one tap away, and the cursor stays', async () => {
    await open();
    expect(document.activeElement).toBe(amount().element);
    expect(amount().attributes('inputmode')).toBe('decimal');
    expect(body().get('[data-slot="amount-code-hint"]').text()).toBe(ru.form.accountCurrency);

    await body().get(`[data-testid="balance-pick-${CASH}"]`).trigger('click');
    await nextTick();
    expect(document.activeElement).toBe(amount().element);
    expect(list().exists()).toBe(false);
    expect(body().get('[data-testid="balance-account"]').text()).toContain('Cash');
    expect(body().get('[data-slot="amount-lead"]').text()).toBe('$');

    await amount().setValue('850');
    await confirm().trigger('click');
    await flushPromises();
    expect(sent).toEqual([
      { path: `/accounts/${CASH}/balances`, body: { amount: '850', note: null } },
    ]);
    expect(body().find('[data-slot="quick-action-sheet"]').exists()).toBe(false);
  });

  it('lists the last one, then the longest untouched, and says so', async () => {
    await open();
    expect(names()).toEqual(['Daily', 'Lari', 'Cash']);
    expect(list().text()).toContain(ru.accounts.balance.pickOrder);
    expect(list().text()).toContain('Обновлён 1 день назад');
    expect(list().text()).toContain('Обновлён 45 дней назад');
    expect(list().text()).toContain(ru.accounts.balance.neverUpdated);
  });

  it('takes the amount before the account just as well', async () => {
    await open();
    await amount().setValue('1200,5');
    await body().get(`[data-testid="balance-pick-${DAILY}"]`).trigger('click');
    await nextTick();
    expect(body().get('[data-testid="balance-change"]').text()).toMatch(/^\+€\s151,60$/);
    await confirm().trigger('click');
    await flushPromises();
    expect(sent[0]).toMatchObject({
      path: `/accounts/${DAILY}/balances`,
      body: { amount: '1200.5' },
    });
  });

  it('never picks an account for the person while there is a choice', async () => {
    await open();
    await amount().setValue('10');
    await confirm().trigger('click');
    await flushPromises();
    expect(sent).toEqual([]);
    expect(list().text()).toContain(ru.accounts.balance.accountRequired);
    expect(body().get('[role="listbox"]').attributes('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(body().get('[role="listbox"]').element);
  });

  it('asks nothing where there is one account', async () => {
    await open([ACCOUNTS[0]!]);
    expect(list().exists()).toBe(false);
    expect(body().get('[data-slot="quick-action-sheet"]').text()).toContain('Cash');
    await amount().setValue('5');
    await confirm().trigger('click');
    await flushPromises();
    expect(sent[0]?.path).toBe(`/accounts/${CASH}/balances`);
  });

  it('shows the way to the first account where there is none', async () => {
    await open([]);
    expect(confirm().element.disabled).toBe(true);
    expect(body().get('[data-slot="quick-action-footer"]').text()).toContain(
      ru.accounts.balance.noAccounts,
    );
    expect(body().get('[data-testid="balance-add-account"]').attributes('href')).toBe(
      '/accounts/new',
    );
  });

  it('says the accounts could not be read, and lets them be read again', async () => {
    accounts = () => json({ code: 'internal', message: '' }, 500);
    await open();
    expect(body().get('[data-slot="quick-action-body"]').text()).toContain(
      ru.accounts.balance.accountsProblem,
    );
    expect(confirm().element.disabled).toBe(true);
    accounts = () => json(ACCOUNTS);
    await body().get('[data-slot="route-error"] button').trigger('click');
    await flushPromises();
    expect(names()).toHaveLength(3);
  });

  it('is chosen from the keyboard: arrows point, Enter takes', async () => {
    await open();
    const box = body().get<HTMLElement>('[role="listbox"]');
    const pointed = () =>
      document.getElementById(box.attributes('aria-activedescendant')!)?.dataset['testid'];
    expect(pointed()).toBe(`balance-pick-${DAILY}`);
    box.element.focus();
    await box.trigger('keydown', { key: 'ArrowDown' });
    expect(pointed()).toBe(`balance-pick-${LARI}`);
    expect(list().exists()).toBe(true);
    await box.trigger('keydown', { key: 'End' });
    expect(pointed()).toBe(`balance-pick-${CASH}`);
    await box.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(body().get('[data-testid="balance-account"]').text()).toContain('Cash');
    expect(document.activeElement).toBe(amount().element);
  });

  it('opens the list again from the chosen account, on that account', async () => {
    await open();
    await body().get(`[data-testid="balance-pick-${LARI}"]`).trigger('click');
    await nextTick();
    await body().get('[data-testid="balance-account"]').trigger('click');
    await flushPromises();
    const box = body().get('[role="listbox"]');
    expect(document.activeElement).toBe(box.element);
    expect(body().get(`[data-testid="balance-pick-${LARI}"]`).attributes('aria-selected')).toBe(
      'true',
    );
  });

  it('writes the amounts the way the screens do: the sign first, the code after', async () => {
    await open();
    const row = (id: string) =>
      body().get(`[data-testid="balance-pick-${id}"] [data-slot="amount-lockup"]`);
    expect(row(CASH).text().replace(/\s/g, ' ')).toMatch(/\$ ?900,00$/);
    await body().get(`[data-testid="balance-pick-${CASH}"]`).trigger('click');
    await nextTick();
    expect(body().get('[data-testid="balance-before"]').text()).toMatch(/^Было \$\s900,00$/);
  });
});

describe('a balance from the "+" while amounts are hidden', () => {
  /** The page as it is drawn and read, for a set of balances. */
  async function page(rows: Row[]) {
    hidden.value = true;
    await open(rows);
    const sheet = body().get('[data-slot="quick-action-sheet"]').element;
    expect(leaks(document, ['1234567', '7654321'])).toEqual([]);
    /* Ids count up from one mount to the next, and the arrival is caught at whichever frame. */
    const html = sheet.outerHTML
      .replace(/(reka-|v-)[\w-]*\d+/g, 'id')
      .replace(/opacity: [\d.]+;|translateY\([\d.]+px\)/g, 'arriving');
    wrapper.unmount();
    return html;
  }

  it('is the same page whatever the balances and their dates are', async () => {
    const pages = new Set<string>();
    for (const balance of ['1234567', '-7654321.5', '10', null])
      for (const balanceRecordedAt of ['2026-11-12T10:00:00.000Z', null])
        pages.add(
          await page([{ ...ACCOUNTS[0]!, balance, balanceRecordedAt } as Row, ACCOUNTS[2]!]),
        );
    expect(pages.size).toBe(1);
    expect([...pages][0]).not.toContain('Обновл');
  });
});
