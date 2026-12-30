import { bindAmountPrivacy } from '@magermoney/ui';
import { leaks } from '@magermoney/ui/test/leaks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import { useToday } from '../src/shared/dates/today';
import QuickActions from '../src/app/QuickActions.vue';
import ru from '../src/locales/ru.json';
import { sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

/**
 * What is typed into one kind of the "+" is there again when the person comes
 * back to it, for as long as the sheet is open.
 */
const USD = '33333333-3333-4333-8333-333333333333';
const EUR = '44444444-4444-4444-8444-444444444444';
const ACCOUNTS = [acc(USD, 'USD', { name: 'Dollars' }), acc(EUR, 'EUR', { name: 'Euros' })];
type Row = (typeof ACCOUNTS)[number];
/** What the API answers a write with, when it is not a refusal. */
let answer: (() => Promise<Response>) | undefined;
let writes: { path: string; body: Record<string, unknown> }[];
let rows: Row[];
let wrapper: VueWrapper;
let refuseBudgets = false;
let queryClient: QueryClient;

const read = apiOf((path) => {
  if (path === '/budgets' && refuseBudgets)
    return json({ code: 'test', message: 'Unavailable' }, 503);
  if (path === '/accounts') return json(rows);
  if (path === '/income-sources')
    return json([{ ...sourceDto, currency: 'USD', defaultAccountId: USD }]);
  return undefined;
});

beforeEach(async () => {
  refuseBudgets = false;
  writes = [];
  answer = undefined;
  rows = ACCOUNTS;
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const mounted = await mountAt(
    QuickActions,
    '/',
    async (path, init) => {
      if (!init?.method || init.method === 'GET') return read(path);
      writes.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return answer?.() ?? json({ code: 'validation_failed', message: '' }, 422);
    },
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
});
afterEach(() => wrapper.unmount());

const body = () => new DOMWrapper(document.body);
const amount = () => body().get<HTMLInputElement>('[data-slot="quick-action-amount"] input');
const field = (id: string) =>
  body().get<HTMLInputElement | HTMLSelectElement>(`[data-testid="${id}"] :is(input, select)`);
async function go(kind: string) {
  await body().get(`[data-testid="segment-${kind}"]`).trigger('click');
  await vi.waitFor(() => expect(body().find(`[data-testid="${kind}-form"]`).exists()).toBe(true));
  await flushPromises();
}
async function press() {
  await body().get('[data-slot="quick-action-confirm"]').trigger('click');
  await flushPromises();
}
const reread = async (now: Row[]) => {
  rows = now;
  await queryClient.refetchQueries({ queryKey: ['accounts'] });
  await flushPromises();
};
const archived = (id: string): Row[] =>
  ACCOUNTS.map((a) =>
    a.id === id ? ({ ...a, archivedAt: '2026-12-27T11:00:00.000Z' } as object as Row) : a,
  );

describe('what is typed into each kind', () => {
  it('opens a purchase without putting a cursor in the amount and sends it from the bar', async () => {
    await go('spend');
    expect(document.activeElement).not.toBe(amount().element);
    expect(body().get('[data-slot="spend-nav"] [data-slot="quick-action-confirm"]').text()).toBe(
      'Записать',
    );
    await field('spend-account').setValue(USD);
    await amount().setValue('18');
    expect(body().get('[data-testid="spend-result"]').text()).toContain('82,00');
    expect(writes).toEqual([]);
    await press();
    await vi.waitFor(() =>
      expect(writes).toMatchObject([
        {
          path: '/spends',
          body: { accountId: USD, budgetId: null, way: 'debit', amount: '18', currency: 'USD' },
        },
      ]),
    );
  });

  it('hides a purchase, the projected balance and the note together', async () => {
    await go('spend');
    await field('spend-account').setValue(USD);
    await reread(ACCOUNTS.map((a) => ({ ...a, balance: '1000000' })));
    await amount().setValue('367890');
    await body().get('[data-testid="spend-note"] :is(textarea,input)').setValue('991237');
    expect(body().get('[data-testid="spend-result"]').text()).toMatch(/632.110/);
    const ask = vi.fn();
    const restore = bindAmountPrivacy({
      hidden: () => true,
      label: () => 'Скрыто',
      reveal: () => 'Показать',
      ask,
    });
    try {
      await flushPromises();
      expect(leaks(document, ['367890', '632110', '991237'])).toEqual([]);
      await press();
      expect(ask).toHaveBeenCalled();
      expect(writes).toEqual([]);
    } finally {
      restore();
    }
  });
  it('a missing list is retried in the sheet without losing the amount', async () => {
    refuseBudgets = true;
    await go('spend');
    await amount().setValue('18');
    expect(body().get('[data-slot="quick-action-confirm"]').attributes('disabled')).toBeDefined();
    const retry = body()
      .findAll('button')
      .find((b) => b.text().includes(ru.readState.retry));
    expect(retry).toBeDefined();
    refuseBudgets = false;
    await retry!.trigger('click');
    await flushPromises();
    expect(field('spend-budget').text()).toContain('Без бюджета');
    expect(amount().element.value).toBe('18');
    expect(writes).toEqual([]);
  });
  it('a stale touch cannot close the purchase that just appeared', async () => {
    await go('spend');
    const close = body().get('[data-slot="quick-action-close"]');
    await close.trigger('pointerdown');
    await close.trigger('click');
    await flushPromises();
    expect(body().find('[data-testid="spend-form"]').exists()).toBe(true);
    await close.trigger('keydown', { key: 'Enter' });
    await close.trigger('click');
    await flushPromises();
    expect(wrapper.props()).toMatchObject({ open: false });
  });
  it('a started purchase stays on the account the person saw if it disappears', async () => {
    queryClient.setQueryData(['accounts', 'last-spend-account'], EUR);
    await go('spend');
    expect(field('spend-account').element.value).toBe(EUR);
    await amount().setValue('18');
    await reread(archived(EUR));
    await press();
    expect(writes).toEqual([]);
    expect(body().get('[data-testid="spend-account"]').text()).toContain('Этого счёта больше нет');
    await field('spend-account').setValue(USD);
    expect(body().find('[data-testid="spend-account"]').exists()).toBe(false);
    expect(body().text()).not.toContain('Этого счёта больше нет');
  });
  it('honours the last active purchase account and excludes archived ones', async () => {
    queryClient.setQueryData(['accounts', 'last-spend-account'], EUR);
    await go('spend');
    expect(field('spend-account').element.value).toBe(EUR);
    await reread(archived(EUR));
    expect(body().find('[data-testid="spend-account"]').exists()).toBe(false);
    await amount().setValue('18');
    await press();
    expect(writes[0]?.body.accountId).toBe(USD);
  });
  it.each([
    ['2036-11-25', '2036-11-28', false],
    ['2036-12-25', '2036-12-23', true],
    ['2036-12-25', '2036-12-25', false],
  ] as const)('uses the close on %s for a purchase on %s', async (takenOn, spentOn, past) => {
    await go('spend');
    try {
      vi.setSystemTime(new Date('2036-12-29T12:00:00Z'));
      useToday();
      queryClient.setQueryData(
        ['snapshots'],
        [
          {
            id: 'close',
            kind: 'closed',
            month: takenOn.slice(0, 7),
            takenOn,
            takenAt: takenOn + 'T12:00:00.000Z',
            rates: [],
            balances: [],
            plannedOutgoUsd: null,
            comment: null,
          },
        ],
      );
      await flushPromises();
      await field('spend-account').setValue(USD);
      await amount().setValue('18');
      await field('spend-day').setValue(spentOn);
      await flushPromises();
      expect(field('spend-day').element.value).toBe(spentOn);
      expect(
        body().get('[data-testid="spend-form"]').text().includes('Трата войдёт в прошлый месяц'),
      ).toBe(past);
    } finally {
      vi.useRealTimers();
      useToday();
    }
  });
  it('is kept while the sheet is open, each kind its own', async () => {
    await body().get(`[data-testid="balance-pick-${EUR}"]`).trigger('click');
    await amount().setValue('700');
    await field('balance-note').setValue('По выписке');
    await go('transfer');
    expect(amount().element.value).toBe('');
    await amount().setValue('15');
    await field('transfer-from').setValue(USD);
    await go('inflow');
    await amount().setValue('250');
    await go('spend');
    await amount().setValue('9,99');
    await field('spend-day').setValue('2026-03-16');

    await go('balance');
    expect(amount().element.value).toBe('700');
    expect(body().get('[data-testid="balance-account"]').text()).toContain('Euros');
    expect(field('balance-note').element.value).toBe('По выписке');
    await go('transfer');
    expect(amount().element.value).toBe('15');
    expect(field('transfer-from').element.value).toBe(USD);
    await go('inflow');
    expect(amount().element.value).toBe('250');
    await go('spend');
    expect(amount().element.value).toBe('9.99'.replace('.', ','));
    expect(field('spend-day').element.value).toBe('2026-03-16');
    /* One sheet at a time, whatever is kept behind it. */
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  });

  it('is kept through the arrows, which pass every kind on the way', async () => {
    await go('spend');
    await field('spend-day').setValue('2026-03-16');
    const radio = () => body().get('[role="radio"][aria-checked="true"]');
    await radio().trigger('keydown', { key: 'ArrowLeft' });
    await flushPromises();
    expect(body().find('[data-testid="balance-form"]').exists()).toBe(true);
    expect(document.activeElement).toBe(radio().element);
    await radio().trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(field('spend-day').element.value).toBe('2026-03-16');
    expect(document.activeElement).toBe(radio().element);
  });

  it('returns to the picker without focusing a field or losing another draft', async () => {
    await go('transfer');
    await amount().setValue('15');
    await go('balance');
    expect(document.activeElement).toBe(body().get('[data-slot="quick-action-title"]').element);
    expect(body().find('[data-slot="quick-action-amount"]').exists()).toBe(false);
    await body().get(`[data-testid="balance-pick-${EUR}"]`).trigger('click');
    expect(amount().element.value).toBe('');
    await go('transfer');
    expect(amount().element.value).toBe('15');
  });

  it('puts the cursor in the amount of the kind that is come back to', async () => {
    await body().get(`[data-testid="balance-pick-${EUR}"]`).trigger('click');
    for (const kind of ['transfer', 'balance', 'spend', 'balance', 'transfer']) {
      await go(kind);
      if (kind === 'spend') expect(document.activeElement).not.toBe(amount().element);
      else expect(document.activeElement).toBe(amount().element);
    }
  });

  it.each(['Escape', 'the button'])('goes when the sheet is closed by %s', async (by) => {
    await body().get(`[data-testid="balance-pick-${EUR}"]`).trigger('click');
    await amount().setValue('700');
    await go('spend');
    await field('spend-day').setValue('2026-03-16');
    await go('transfer');
    await amount().setValue('15');
    if (by === 'Escape') await body().get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
    else await body().get('[data-slot="quick-action-close"]').trigger('click');
    await flushPromises();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(0);

    await wrapper.setProps({ open: true });
    await flushPromises();
    await body().get(`[data-testid="balance-pick-${EUR}"]`).trigger('click');
    expect(amount().element.value).toBe('');
    await go('transfer');
    expect(amount().element.value).toBe('');
    await go('spend');
    expect(field('spend-day').element.value).not.toBe('2026-03-16');
  });
});

const written = () =>
  json(
    {
      id: '99999999-9999-4999-8999-999999999999',
      accountId: EUR,
      amount: '700',
      recordedAt: '2026-12-27T12:00:00.000Z',
      origin: 'manual',
      transferId: null,
      inflowId: null,
      note: null,
    },
    201,
  );

describe('a slow answer to one kind while another is being typed', () => {
  it('leaves the sheet open, and the kind that was written empty', async () => {
    let arrive: (answer: Response) => void = () => {};
    answer = () => new Promise((resolve) => (arrive = resolve));
    await body().get(`[data-testid="balance-pick-${EUR}"]`).trigger('click');
    await amount().setValue('700');
    await press();
    expect(writes).toHaveLength(1);
    await go('transfer');
    await amount().setValue('15');
    arrive(written());
    await flushPromises();
    expect(amount().element.value).toBe('15');
    /* Left as it was typed, it would be written a second time. */
    await go('balance');
    await body().get(`[data-testid="balance-pick-${EUR}"]`).trigger('click');
    expect(amount().element.value).toBe('');
  });
});

describe('a slow answer to a sheet that was closed', () => {
  it('does not close the next one over what is typed there', async () => {
    let arrive: (answer: Response) => void = () => {};
    answer = () => new Promise((resolve) => (arrive = resolve));
    await body().get(`[data-testid="balance-pick-${EUR}"]`).trigger('click');
    await amount().setValue('700');
    await press();
    await body().get('[data-slot="quick-action-close"]').trigger('click');
    await flushPromises();
    await wrapper.setProps({ open: true });
    await flushPromises();
    await body().get(`[data-testid="balance-pick-${EUR}"]`).trigger('click');
    await amount().setValue('15');
    arrive(written());
    await flushPromises();
    expect(amount().element.value).toBe('15');
  });
});

describe('an account a transfer or an inflow cannot use', () => {
  it('refuses a transfer to the account it comes from, however that came about', async () => {
    await go('transfer');
    await amount().setValue('10');
    await field('transfer-to').setValue(USD);
    await field('transfer-from').setValue(USD);
    await press();
    expect(body().get('[data-testid="transfer-to"]').text()).toContain(ru.transfers.sameAccount);
    expect(writes).toEqual([]);
  });

  it.each([
    ['from', USD],
    ['to', EUR],
  ])('says that the account it goes %s was archived meanwhile', async (side, id) => {
    await go('transfer');
    await amount().setValue('10');
    await field('transfer-from').setValue(USD);
    await field('transfer-to').setValue(EUR);
    await field('transfer-received').setValue('9');
    await reread(archived(id));
    expect(body().get(`[data-testid="transfer-${side}"]`).text()).toContain(
      ru.transfers.accountArchived,
    );
    await press();
    expect(writes).toEqual([]);
  });

  /* Before, an inflow went out with no account at all, or on to the archived one. */
  it.each([
    ['deleted', () => ACCOUNTS.filter((a) => a.id !== USD), ru.inflows.accountGone],
    ['archived', () => archived(USD), ru.inflows.accountArchived],
  ])('says that the account of an inflow was %s meanwhile', async (_what, now, said) => {
    await go('inflow');
    expect(field('inflow-account').element.value).toBe(USD);
    await amount().setValue('10');
    await reread(now());
    expect(body().get('[data-testid="inflow-account"]').text()).toContain(said);
    await press();
    expect(writes).toEqual([]);
    await field('inflow-account').setValue('');
    await press();
    expect(writes.map((w) => w.path)).toEqual(['/inflows']);
    expect(writes[0]?.body).not.toHaveProperty('accountId');
  });

  it('does not put an inflow on the usual account of its source once that is archived', async () => {
    await wrapper.setProps({ open: false });
    await reread(archived(USD));
    await wrapper.setProps({ open: true });
    await flushPromises();
    await go('inflow');
    expect(field('inflow-account').element.value).toBe('');
    await amount().setValue('10');
    await press();
    expect(writes[0]?.body).toMatchObject({ amount: '10' });
    expect(writes[0]?.body).not.toHaveProperty('accountId');
    expect(
      body().get('[data-testid="inflow-form"]').find('[data-slot="field-row-error"]').exists(),
    ).toBe(false);
  });
});
