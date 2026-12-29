import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { QueryClient } from '@tanstack/vue-query';
import { bindAmountPrivacy } from '@magermoney/ui';
import { leaks } from '@magermoney/ui/test/leaks';
import QuickActions from '../src/app/QuickActions.vue';
import ru from '../src/locales/ru.json';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { typedBody } from './fixtures/typed-body.js';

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
let accounts: () => Response | Promise<Response>;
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

/** What another device did meanwhile, as it comes with the next reading of the accounts. */
let reread: (rows: Row[]) => Promise<void>;
const pick = async (id: string) => {
  await body().get(`[data-testid="balance-pick-${id}"]`).trigger('click');
  await nextTick();
};
const press = async () => {
  await confirm().trigger('click');
  await flushPromises();
};
const chosen = () => body().get('[data-testid="balance-account"]');

async function open(rows?: Row[]) {
  if (rows) accounts = () => json(rows);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  reread = async (now) => {
    accounts = () => json(now);
    await queryClient.refetchQueries({ queryKey: ['accounts'] });
    await flushPromises();
  };
  const mounted = await mountAt(
    QuickActions,
    '/',
    apiOf((path, init) => {
      if (init?.method === 'POST') {
        sent.push({ path, body: typedBody(init.body) });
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
    false,
    queryClient,
  );
  wrapper = mounted.wrapper as unknown as VueWrapper;
  await flushPromises();
}

describe('a balance from the "+"', () => {
  it('opens on its name and asks for the account before the amount', async () => {
    await open();
    expect(document.activeElement).toBe(body().get('[data-slot="quick-action-title"]').element);
    expect(list().exists()).toBe(true);
    expect(body().find('[data-slot="quick-action-amount"]').exists()).toBe(false);
    expect(body().find('[data-testid="balance-recorded-at"]').exists()).toBe(false);
    expect(body().find('[data-testid="balance-note"]').exists()).toBe(false);

    await body().get(`[data-testid="balance-pick-${CASH}"]`).trigger('click');
    await nextTick();
    expect(document.activeElement).not.toBe(amount().element);
    expect(amount().attributes('inputmode')).toBe('decimal');
    expect(body().get('[data-testid="balance-fields-ready"]').text()).toContain('Cash');
    expect(body().get('[data-testid="balance-fields-ready"]').attributes('role')).toBe('status');
    expect(list().exists()).toBe(false);
    expect(chosen().text()).toContain('Cash');
    expect(
      chosen().element.compareDocumentPosition(amount().element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(body().get('[data-slot="amount-lead"]').text()).toBe('$');

    await amount().setValue('850');
    await confirm().trigger('click');
    await flushPromises();
    expect(sent).toEqual([
      { path: `/accounts/${CASH}/balances`, body: { amount: '850', note: null } },
    ]);
    expect(body().find('[data-slot="quick-action-sheet"]').exists()).toBe(false);
  });

  it('lists the last one, then the longest untouched, with no ordering hint', async () => {
    await open();
    expect(names()).toEqual(['Daily', 'Lari', 'Cash']);
    expect(list().find('[data-slot="field-row-hint"]').exists()).toBe(false);
    expect(list().find('[role="group"]').exists()).toBe(false);
    expect(list().text()).toContain('Обновлён 1 день назад');
    expect(list().text()).toContain('Обновлён 45 дней назад');
    expect(list().text()).toContain(ru.accounts.balance.neverUpdated);
  });

  it('keeps the typed amount and shows the new currency when the account changes', async () => {
    await open();
    await pick(CASH);
    await amount().setValue('1200,5');
    await chosen().trigger('click');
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

  it('has no input to aim at while the accounts are on the way', async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => (release = resolve));
    accounts = () => pending;
    await open();
    expect(body().find('[data-testid="balance-form"] input').exists()).toBe(false);
    expect(confirm().element.disabled).toBe(true);
    release(json(ACCOUNTS));
    await flushPromises();
    expect(names()).toHaveLength(3);
    expect(body().find('[data-testid="balance-form"] input').exists()).toBe(false);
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

  /* The next one of a round is at the top, and the one just written is out of the way. */
  it('puts what was updated today at the end, but not what a transfer moved today', async () => {
    const today = '2026-12-27T08:00:00.000Z';
    await open([
      { ...ACCOUNTS[2]!, balanceRecordedAt: today, balanceDeclaredAt: today } as Row,
      {
        ...ACCOUNTS[0]!,
        balanceRecordedAt: today,
        balanceDeclaredAt: '2026-11-12T10:00:00.000Z',
      } as Row,
      ACCOUNTS[1]!,
    ]);
    expect(names()).toEqual(['Cash', 'Lari', 'Daily']);
    const row = (id: string) => body().get(`[data-testid="balance-pick-${id}"]`).text();
    expect(row(CASH)).toContain('Обновлён 45 дней назад');
    const done = list().get('[role="group"]');
    expect(done.attributes('aria-label')).toBe('Обновлены сегодня');
    expect(done.text()).toContain('Обновлены сегодня');
    expect(done.findAll('[role="option"]').map((o) => o.attributes('data-testid'))).toEqual([
      `balance-pick-${DAILY}`,
    ]);
    expect(row(DAILY)).not.toContain(ru.accounts.balance.updatedToday);
    hidden.value = true;
    await nextTick();
    expect(list().find('[role="group"]').exists()).toBe(false);
    expect(list().text()).not.toContain('сегодня');
    expect(names()).toEqual(['Cash', 'Lari', 'Daily']);
  });

  it('marks the chosen account in the list with more than a tint', async () => {
    await open();
    const marks = () =>
      body()
        .findAll('[role="option"]')
        .filter((o) => o.find('[data-slot="picked-mark"]').exists())
        .map((o) => o.attributes('data-testid'));
    expect(marks()).toEqual([]);
    await pick(LARI);
    await chosen().trigger('click');
    await flushPromises();
    expect(marks()).toEqual([`balance-pick-${LARI}`]);
  });

  /* A sheet is kept between two openings, and the second person to open it has pressed nothing. */
  it('opens again with nothing marked and nothing typed', async () => {
    await open();
    await press();
    expect(body().findAll('[aria-invalid="true"]')).toHaveLength(1);
    await pick(CASH);
    await amount().setValue('5');
    await body().get('[data-slot="quick-action-close"]').trigger('click');
    await flushPromises();
    expect(body().find('[data-slot="quick-action-sheet"]').exists()).toBe(false);
    await wrapper.setProps({ open: true });
    await flushPromises();
    expect(list().exists()).toBe(true);
    await pick(CASH);
    expect(amount().element.value).toBe('');
    expect(body().findAll('[aria-invalid="true"]')).toHaveLength(0);
    expect(body().findAll('[data-slot="field-row-error"]')).toHaveLength(0);
  });

  describe('below zero on an account that cannot be', () => {
    const debit = () => body().get('[data-slot="quick-action-amount"]').text();

    it('rechecks a negative credit balance after choosing a debit account', async () => {
      await open([
        ACCOUNTS[0]!,
        { ...ACCOUNTS[2]!, kind: 'card', cardType: 'credit' } as unknown as Row,
      ]);
      await pick(DAILY);
      await amount().setValue('-5');
      await amount().trigger('blur');
      expect(debit()).not.toContain(ru.accounts.balance.notNegative);
      await chosen().trigger('click');
      await pick(CASH);
      expect(debit()).toContain(ru.accounts.balance.notNegative);
      expect(body().find('[data-testid="balance-change"]').exists()).toBe(false);
      await press();
      expect(sent).toEqual([]);
      expect(debit()).toContain(ru.accounts.balance.notNegative);
      expect(debit()).not.toContain('Знаков после запятой');
    });

    it('says so when it is typed after it', async () => {
      await open();
      await pick(CASH);
      await amount().setValue('-5');
      expect(debit()).toContain(ru.accounts.balance.notNegative);
      expect(debit()).not.toContain('Знаков после запятой');
      await press();
      expect(sent).toEqual([]);
      await amount().setValue('5');
      await press();
      expect(sent[0]?.body).toMatchObject({ amount: '5' });
    });

    it('takes it on a credit card', async () => {
      await open([
        { ...ACCOUNTS[0]!, kind: 'card', cardType: 'credit' } as unknown as Row,
        ACCOUNTS[1]!,
      ]);
      await pick(CASH);
      await amount().setValue('-5');
      await press();
      expect(sent[0]?.body).toMatchObject({ amount: '-5' });
    });
  });

  /* Deleted or archived on another device while the sheet is open: say it, ask for another, send nothing. */
  describe.each([
    ['deleted', ru.accounts.balance.pickedGone, (rows: Row[]) => rows.filter((a) => a.id !== CASH)],
    [
      'archived',
      ru.accounts.balance.pickedArchived,
      (rows: Row[]) =>
        rows.map((a) => (a.id === CASH ? { ...a, archivedAt: '2026-12-27T11:00:00.000Z' } : a)),
    ],
  ] as const)('the chosen account is %s meanwhile', (_what, said, without) => {
    it.each([
      ['one is left', [ACCOUNTS[0]!, ACCOUNTS[2]!]],
      ['several are left', ACCOUNTS],
    ])('names it and asks for another while %s', async (_left, rows) => {
      await open(rows as Row[]);
      await pick(CASH);
      await amount().setValue('300');
      await reread(without(rows as Row[]) as Row[]);

      expect(chosen().text()).toContain('Cash');
      expect(chosen().text()).toContain(said);
      await press();
      expect(sent).toEqual([]);
      expect(chosen().attributes('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(chosen().element);

      await chosen().trigger('click');
      await flushPromises();
      expect(list().text()).toContain(said);
      expect(names()).not.toContain('Cash');
      await pick(DAILY);
      expect(body().get('[data-slot="quick-action-body"]').text()).not.toContain(said);
      expect(body().get('[data-slot="quick-action-body"]').text()).toContain('Daily');
      await press();
      expect(sent).toEqual([
        { path: `/accounts/${DAILY}/balances`, body: { amount: '300', note: null } },
      ]);
    });

    it('leads to a new account where none is left', async () => {
      await open([ACCOUNTS[0]!]);
      await reread(without([ACCOUNTS[0]!]) as Row[]);
      expect(confirm().element.disabled).toBe(true);
      expect(body().find('[data-testid="balance-add-account"]').exists()).toBe(true);
    });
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
    expect([...pages][0]).not.toMatch(/Обновлён (сегодня|\d)|Ещё не обновлялся/);
  });

  /* The order is of dates alone, and which of them a person wrote is not told either. */
  it('is in the same order whatever the balances are', async () => {
    const orders = new Set<string>();
    for (const balances of [
      ['1', '2', '3'],
      ['900', '-5', null],
    ]) {
      hidden.value = true;
      await open(ACCOUNTS.map((a, i) => ({ ...a, balance: balances[i]! })) as Row[]);
      orders.add(names().join());
      wrapper.unmount();
    }
    expect([...orders]).toEqual(['Daily,Lari,Cash']);
  });
});
