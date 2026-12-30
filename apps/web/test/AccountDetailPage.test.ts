import ru from '../src/locales/ru.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from 'vue';
import { flushPromises } from '@vue/test-utils';
import AccountDetailPage from '../src/modules/accounts/ui/AccountDetailPage.vue';
import { acc, apiOf, cur, json, mountAt, type Fetch } from './fixtures/income-mount.js';
import { leaks } from '@magermoney/ui/test/leaks';
import { amountsSwitch, giveWidth, page, stillClock } from './fixtures/hidden-amounts.js';
import { said } from './fixtures/toasts.js';
import { formatDay } from '../src/shared/dates/format.js';

const toast = vi.fn();
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

/** The account of the address, the way `AccountsScreen` hands it over. */
const mountDetail = (fetch: Fetch, inShell = false) =>
  mountAt(
    inShell ? { render: () => h(AccountDetailPage, { accountId: ACCOUNT_ID }) } : AccountDetailPage,
    `/accounts/${ACCOUNT_ID}`,
    fetch,
    (inShell ? {} : { props: { accountId: ACCOUNT_ID } }) as never,
    inShell,
  );

/** Every path the mounted screen asked for, in order. */
const paths: string[] = [];

const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333';
const LATEST = '99999999-9999-4999-8999-999999999999';
const OLDER = '22222222-2222-4222-8222-222222222222';
const INFLOW_ID = '88888888-8888-4888-8888-888888888888';

/*
 * The screen opens on the month it is read in, so the journal is written
 * against today rather than against a date that would leave the month a year
 * from now. Local noon keeps every entry on its own day in any time zone.
 */
const now = new Date();
const day = (dayOfMonth: number, monthsBack = 0, hour = 12) =>
  new Date(now.getFullYear(), now.getMonth() - monthsBack, dayOfMonth, hour).toISOString();
const isoDay = (recordedAt: string) => recordedAt.slice(0, 10);

const entry = (id: string, amount: string, recordedAt: string, over: object = {}) => ({
  id,
  accountId: ACCOUNT_ID,
  amount,
  recordedAt,
  origin: 'manual' as const,
  transferId: null,
  inflowId: null,
  note: null,
  ...over,
});

/** `journalAnswer` is told which read of the journal this is, the first being 1. */
const mountAnswering = (journalAnswer: (read: number) => Response) => {
  let reads = 0;
  return mountDetail(
    apiOf((path) => {
      paths.push(path);
      if (path === '/accounts') return json([acc(ACCOUNT_ID, 'USD')]);
      if (path.startsWith(`/accounts/${ACCOUNT_ID}/balances`)) return journalAnswer(++reads);
      if (path === '/rates/refresh')
        return json({ stored: 2, refreshed: true, refreshedAt: '2026-09-20T09:00:00.000Z' });
      return undefined;
    }),
  );
};
const mountWith = (entries: ReturnType<typeof entry>[]) => mountAnswering(() => json(entries));
/* What the API answers when it cannot read the journal: a 401 on a stale token, a 500. */
const failed = () => json({ code: 'internal', message: 'Something went wrong' }, 500);
const journalReads = () =>
  paths.filter((p) => p.startsWith(`/accounts/${ACCOUNT_ID}/balances`)).length;
const pull = async (wrapper: Awaited<ReturnType<typeof mountWith>>['wrapper']) => {
  const { PullToRefresh } = await import('@magermoney/ui');
  await (
    wrapper.findComponent(PullToRefresh).vm as unknown as { refresh: () => Promise<void> }
  ).refresh();
  await flushPromises();
};

/* A month with all three kinds of movement on it, newest first. */
const journal = [
  entry(LATEST, '1500', day(20), {
    origin: 'transfer',
    transferId: '44444444-4444-4444-8444-444444444444',
  }),
  entry(INFLOW_ID, '1700', day(20, 0, 9), {
    origin: 'inflow',
    inflowId: '55555555-5555-4555-8555-555555555555',
    note: 'Аванс',
  }),
  entry(OLDER, '1000', day(5)),
  entry('11111111-1111-4111-8111-111111111111', '900', day(18, 1)),
];

it('keeps all wallet digits on the account screen', async () => {
  const { wrapper } = await mountDetail(
    apiOf((path) => {
      if (path === '/me/currencies')
        return json([
          cur('EUR'),
          { ...cur('BTC'), kind: 'crypto', scale: 8, rateSource: 'coingecko' },
        ]);
      if (path === '/accounts') return json([acc(ACCOUNT_ID, 'BTC', { balance: '0.18450001' })]);
    }),
  );
  await flushPromises();
  expect(wrapper.get('[data-testid="account-card"] [data-slot="amount-fraction"]').text()).toBe(
    ',18450001',
  );
  wrapper.unmount();
});

describe('the entries of a Spend', () => {
  const SPEND = '77777777-7777-4777-8777-777777777777';
  const by = (spendId: string | null) => ({ bySpend: true, spendId });
  const row = (n: number) => `66666666-6666-4666-8666-66666666666${n}`;
  const world = [
    entry(row(4), '940', day(20), by(null)),
    entry(row(3), '950', day(19), by(SPEND)),
    entry(row(2), '940', day(18), by(SPEND)),
    entry(row(1), '1000', day(5)),
  ];

  it('are named as a Spend, its correction and a deleted one', async () => {
    const { wrapper } = await mountWith(world);
    await flushPromises();
    const title = (n: number) =>
      wrapper
        .get(`[data-testid="balance-entry-${row(n)}"] [data-slot="transaction-row-title"]`)
        .text();
    expect([2, 3, 4].map(title)).toEqual(['Трата', 'Поправка траты', 'Удалённая трата']);
    wrapper.unmount();
  });

  it('lead to the form of the Spend, and none is corrected as a balance, the newest one either', async () => {
    const { wrapper } = await mountWith(world);
    await flushPromises();
    const at = (n: number) => wrapper.get(`[data-testid="balance-entry-${row(n)}"]`);
    for (const n of [2, 3]) expect(at(n).attributes('href')).toBe(`/plan/spends/${SPEND}/edit`);
    /* A deleted Spend has no form, and the balance under them all is not the newest entry. */
    for (const n of [1, 4]) expect(at(n).element.tagName).toBe('DIV');
    await at(4).trigger('click');
    expect(document.querySelector('[data-testid="balance-delete"]')).toBeNull();
    wrapper.unmount();
  });
});

it('opens with the correction of the balance that could not be undone', async () => {
  const newest = entry(OLDER, '1000', day(5));
  const { wrapper, router } = await mountAt(
    AccountDetailPage,
    `/accounts/${ACCOUNT_ID}?correct=${OLDER}`,
    apiOf((path) => {
      if (path === '/accounts') return json([acc(ACCOUNT_ID, 'USD')]);
      return path.startsWith(`/accounts/${ACCOUNT_ID}/balances`) ? json([newest]) : undefined;
    }),
    { props: { accountId: ACCOUNT_ID } } as never,
  );
  await flushPromises();
  expect(document.querySelector('[data-testid="balance-delete"]')).not.toBeNull();
  /* Once: a reload or a Back does not open it again. */
  expect(router.currentRoute.value.query).toEqual({});
  wrapper.unmount();
});

describe('AccountDetailPage', () => {
  it('reads the month as movements grouped by the day they fell on', async () => {
    const { wrapper } = await mountWith(journal);
    await flushPromises();

    const first = wrapper.get(`[data-testid="account-day-${isoDay(day(20))}"]`);
    expect(first.findAll('[data-slot="transaction-row"]')).toHaveLength(2);
    /* −200 and +700 on the same day: the heading adds them up and keeps the sign. */
    expect(first.get('[data-testid="account-day-total"]').text()).toContain('+');
    expect(first.get('[data-testid="account-day-total"]').text()).toContain('500');
    /* One operation is its own total; the same figure twice is noise. */
    const single = wrapper.get(`[data-testid="account-day-${isoDay(day(5))}"]`);
    expect(single.find('[data-testid="account-day-total"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('splits the month by where the money came from, and says what came in and went out', async () => {
    const { wrapper } = await mountWith(journal);
    await flushPromises();

    const legend = wrapper.findAll('[data-slot="donut-legend-chip"]');
    expect(legend.map((c) => c.attributes('data-segment-id'))).toEqual([
      'inflow',
      'transfer',
      'manual',
    ]);
    expect(wrapper.get('[data-testid="account-incoming"]').text()).toContain('800');
    expect(wrapper.get('[data-testid="account-outgoing"]').text()).toContain('200');
    wrapper.unmount();
  });

  /* Turnover is a sum nobody has ever seen in a bank: 1 000 on a month that gained 600. */
  it('sets what the month did to the balance in the ring, and the two balances under it', async () => {
    const { wrapper } = await mountWith(journal);
    await flushPromises();

    const centre = wrapper.get('[data-slot="donut-centre"]').text();
    expect(centre).toContain('+');
    expect(centre).toContain('600');
    expect(wrapper.get('[data-slot="donut-caption"]').text().replace(/\s/g, '')).toBe(
      'Было$900,00,стало$1500,00',
    );
    wrapper.unmount();
  });

  it('draws no ring of one slice: it would be a picture of nothing', async () => {
    const { wrapper } = await mountWith([
      entry(LATEST, '1500', day(5)),
      entry(OLDER, '900', day(18, 1)),
    ]);
    await flushPromises();
    expect(wrapper.find('[data-testid="account-donut"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="account-incoming"]').text()).toContain('600');
    wrapper.unmount();
  });

  it('names the account on the other side of a transfer', async () => {
    const SAVINGS = '66666666-6666-4666-8666-666666666666';
    const transfer = (id: string, from: string, to: string) => ({
      id,
      fromAccountId: from,
      toAccountId: to,
      amountSent: '200',
      amountReceived: '200',
      occurredAt: day(20),
      note: null,
      realisedRate: null,
      fee: '0',
    });
    const OUT = '44444444-4444-4444-8444-444444444444';
    const IN = '77777777-7777-4777-8777-777777777777';
    const { wrapper } = await mountDetail(
      apiOf((path) => {
        if (path === '/accounts')
          return json([acc(ACCOUNT_ID, 'USD'), acc(SAVINGS, 'USD', { name: 'Накопительный' })]);
        if (path.startsWith('/transfers'))
          return json([transfer(OUT, ACCOUNT_ID, SAVINGS), transfer(IN, SAVINGS, ACCOUNT_ID)]);
        if (path.startsWith(`/accounts/${ACCOUNT_ID}/balances`))
          return json([
            entry(LATEST, '1500', day(20), { origin: 'transfer', transferId: OUT }),
            entry(INFLOW_ID, '1700', day(19), { origin: 'transfer', transferId: IN }),
            entry(OLDER, '1500', day(5)),
          ]);
        return undefined;
      }),
    );
    await flushPromises();
    expect(wrapper.get(`[data-testid="balance-entry-${LATEST}"]`).text()).toContain(
      'На счёт Накопительный',
    );
    expect(wrapper.get(`[data-testid="balance-entry-${INFLOW_ID}"]`).text()).toContain(
      'Со счёта Накопительный',
    );
    wrapper.unmount();
  });

  it('shows the last few operations and opens the rest in place', async () => {
    const { wrapper } = await mountWith(
      Array.from({ length: 9 }, (_, i) =>
        entry(`${i}`.repeat(8) + LATEST.slice(8), String(1000 + (9 - i) * 10), day(20 - i)),
      ),
    );
    await flushPromises();
    expect(wrapper.findAll('[data-slot="transaction-row"]')).toHaveLength(5);

    await wrapper.get('[data-testid="account-operations-more"]').trigger('click');
    expect(wrapper.findAll('[data-slot="transaction-row"]')).toHaveLength(9);
    expect(wrapper.find('[data-testid="account-operations-more"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('narrows the list to the slice that was picked, and says so with a chip that drops it', async () => {
    const { wrapper } = await mountWith(journal);
    await flushPromises();

    await wrapper.get('[data-slot="donut-legend-chip"][data-segment-id="inflow"]').trigger('click');
    expect(wrapper.findAll('[data-slot="transaction-row"]')).toHaveLength(1);
    const chip = wrapper.get('[data-testid="account-filters"]');
    expect(chip.text()).toContain('Поступление');

    await chip.get('[data-slot="filter-chip-remove"]').trigger('click');
    expect(wrapper.findAll('[data-slot="transaction-row"]')).toHaveLength(3);
    wrapper.unmount();
  });

  it('names a month that is not the running one as a filter that drops back to it', async () => {
    const { wrapper } = await mountWith(journal);
    await flushPromises();

    await wrapper.get('[data-testid="account-period-open"]').trigger('click');
    await flushPromises();
    const back = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const click = (id: string) =>
      (document.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click();
    if (back.getFullYear() !== now.getFullYear()) click('period-prev-year');
    await flushPromises();
    click(`period-month-${back.getMonth() + 1}`);
    await flushPromises();
    click('period-apply');
    await flushPromises();
    /* Last month holds the account's first entry: 900 arriving. */
    expect(wrapper.get('[data-testid="account-incoming"]').text()).toContain('900');
    expect(wrapper.find('[data-testid="account-filters"]').exists()).toBe(true);

    await wrapper
      .get('[data-testid="account-filters"] [data-slot="filter-chip-remove"]')
      .trigger('click');
    expect(wrapper.get('[data-testid="account-incoming"]').text()).toContain('800');
    wrapper.unmount();
  });

  it('changes the month only once the sheet is applied', async () => {
    const { wrapper } = await mountWith(journal);
    await flushPromises();

    await wrapper.get('[data-testid="account-period-open"]').trigger('click');
    await flushPromises();
    const sheet = document.body;
    /* A year back, where this journal has nothing, whichever month today is in. */
    (sheet.querySelector('[data-testid="period-prev-year"]') as HTMLButtonElement).click();
    await flushPromises();
    (sheet.querySelector('[data-testid="period-month-1"]') as HTMLButtonElement).click();
    await flushPromises();
    /* Picked, not applied: the screen is still reading the month it opened on. */
    expect(wrapper.get('[data-testid="account-incoming"]').text()).toContain('800');

    (sheet.querySelector('[data-testid="period-apply"]') as HTMLButtonElement).click();
    await flushPromises();
    expect(wrapper.find('[data-testid="account-empty-period"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('tells a quiet month apart from an account that was never written down', async () => {
    const quiet = await mountWith([entry(OLDER, '1000', day(18, 2))]);
    await flushPromises();
    expect(quiet.wrapper.find('[data-testid="account-empty-period"]').exists()).toBe(true);
    expect(quiet.wrapper.find('[data-testid="account-no-history"]').exists()).toBe(false);
    quiet.wrapper.unmount();

    const blank = await mountWith([]);
    await flushPromises();
    expect(blank.wrapper.find('[data-testid="account-no-history"]').exists()).toBe(true);
    expect(blank.wrapper.find('[data-testid="account-empty-period"]').exists()).toBe(false);
    blank.wrapper.unmount();
  });

  /*
   * A journal that never arrived is not an empty account: «no balances yet»
   * and a ring of zeros over an account holding money would be a lie told
   * with confidence. The card stays — it comes from the account list, which
   * did arrive.
   */
  it('says the journal did not load instead of calling the account empty', async () => {
    const { wrapper } = await mountAnswering(() => failed());
    await flushPromises();

    const error = wrapper.get('[data-testid="account-journal-error"]');
    expect(error.attributes('role')).toBe('alert');
    expect(error.text()).toContain('Не удалось загрузить операции');
    expect(error.find('[data-testid="account-journal-retry"]').exists()).toBe(true);

    expect(wrapper.find('[data-testid="account-card"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="account-no-history"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="account-empty-period"]').exists()).toBe(false);
    /* Nothing that would read as a zero month over a journal nobody has seen. */
    expect(wrapper.find('[data-testid="account-incoming"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="account-outgoing"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="account-donut"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('reads the journal again from the error and shows the month once it arrives', async () => {
    paths.length = 0;
    const { wrapper } = await mountAnswering((read) => (read === 1 ? failed() : json(journal)));
    await flushPromises();
    expect(wrapper.find('[data-testid="account-journal-error"]').exists()).toBe(true);

    await wrapper.get('[data-testid="account-journal-retry"]').trigger('click');
    await flushPromises();

    expect(journalReads()).toBe(2);
    expect(wrapper.find('[data-testid="account-journal-error"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-slot="transaction-row"]')).toHaveLength(3);
    expect(wrapper.get('[data-testid="account-incoming"]').text()).toContain('800');
    wrapper.unmount();
  });

  /*
   * A refresh that fails over a journal already on screen leaves the journal
   * a little old, not unknown: it stays, and the error is kept for the case
   * where there is nothing to show.
   */
  it('keeps the journal on screen when a pull fails to read it again', async () => {
    paths.length = 0;
    const { wrapper } = await mountAnswering((read) => (read === 1 ? json(journal) : failed()));
    await flushPromises();
    expect(wrapper.findAll('[data-slot="transaction-row"]')).toHaveLength(3);

    await pull(wrapper);

    /* The second read went out and failed; the screen still shows the first. */
    expect(journalReads()).toBe(2);
    expect(wrapper.findAll('[data-slot="transaction-row"]')).toHaveLength(3);
    expect(wrapper.find('[data-testid="account-journal-error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers the edit on the latest entry only while a person wrote it', async () => {
    const { wrapper } = await mountWith([entry(LATEST, '100', day(5))]);
    await flushPromises();
    expect(wrapper.get(`[data-testid="balance-entry-${LATEST}"]`).element.tagName).toBe('BUTTON');
    wrapper.unmount();
  });

  it('freezes the latest entry when an inflow wrote it — it is changed through that inflow', async () => {
    const { wrapper } = await mountWith([
      entry(LATEST, '600', day(6), { origin: 'inflow', inflowId: INFLOW_ID }),
      entry(OLDER, '100', day(5)),
    ]);
    await flushPromises();
    expect(wrapper.get(`[data-testid="balance-entry-${LATEST}"]`).element.tagName).toBe('DIV');
    // Nor does the freeze hand the edit to the manual entry under it.
    expect(wrapper.get(`[data-testid="balance-entry-${OLDER}"]`).element.tagName).toBe('DIV');
    wrapper.unmount();
  });

  /*
   * The account's name is the bar's title on a phone, and changing the account
   * is the bar's action — it used to be the first line of the ⋯ menu, which is
   * a long way round for the one thing you open an account to change.
   */
  it('names itself in the top bar and offers the edit there', async () => {
    const account = acc(ACCOUNT_ID, 'USD');
    const fetch = vi.fn(
      apiOf((path) => {
        if (path === '/accounts') return json([account]);
        if (path.startsWith(`/accounts/${ACCOUNT_ID}/balances`)) return json([]);
        return undefined;
      }),
    );
    const { wrapper, router } = await mountDetail(fetch, true);
    await flushPromises();

    expect(wrapper.get('[data-testid="page-title"]').text()).toBe(account.name);

    await wrapper.get('[data-testid="account-edit"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe(`/accounts/${ACCOUNT_ID}/edit`);
    wrapper.unmount();
  });

  /* Named once, in one place: in the bar if it fits there, on the card if it does not. */
  it.each([
    ['Everyday', 'Everyday', true],
    ['Savings for travel and repairs', ru.accounts.detailTitle, false],
  ])('writes «%s» whole, in the bar or on the card', async (name, inBar, hidden) => {
    const { wrapper } = await mountAt(
      { render: () => h(AccountDetailPage, { accountId: ACCOUNT_ID }) },
      `/accounts/${ACCOUNT_ID}`,
      apiOf((path) => {
        if (path === '/accounts') return json([{ ...acc(ACCOUNT_ID, 'USD'), name }]);
        if (path.startsWith(`/accounts/${ACCOUNT_ID}/balances`)) return json([]);
        return undefined;
      }),
      {},
      true,
    );
    await flushPromises();
    expect(wrapper.get('[data-testid="page-title"]').text()).toBe(inBar);
    const heading = wrapper.get('[data-testid="account-name"]');
    expect(heading.text()).toBe(name);
    expect(heading.classes().includes('sr-only')).toBe(hidden);
    wrapper.unmount();
  });

  /*
   * Deleting is the one line of the ⋯ menu that destroys something, and the
   * red that says so has to survive the highlight. The menu highlights by
   * focus, under the pointer as well as from the keyboard, and an item's own
   * focus colour outranks a red class laid on it; the item's destructive
   * variant is what keeps the red (`packages/ui/test/menu-item-contrast.test.ts`).
   */
  it('marks the delete in its menu as destructive, so it stays red when highlighted', async () => {
    const { wrapper } = await mountWith(journal);
    await flushPromises();

    await wrapper.get('[data-testid="account-menu"]').trigger('keydown', { key: 'Enter' });
    await flushPromises();

    const items = [...document.querySelectorAll('[data-slot="dropdown-menu-item"]')];
    const remove = items.find((item) => item.textContent?.trim() === 'Удалить');
    expect(remove?.getAttribute('data-variant')).toBe('destructive');
    wrapper.unmount();
  });

  /*
   * The star is the whole way an account gets onto Home, so it has to be both
   * the switch and the readout: one tap patches the account, and the button
   * says which way it now stands.
   */
  it('puts the account on Home with the star, and says so afterwards', async () => {
    const account = acc(ACCOUNT_ID, 'USD');
    const fetch = vi.fn(
      apiOf((path, init) => {
        if (path === `/accounts/${ACCOUNT_ID}` && init?.method === 'PATCH') {
          const patch = JSON.parse(String(init.body)) as { isPinned: boolean };
          Object.assign(account, patch);
          return json(account);
        }
        if (path === '/accounts') return json([account]);
        if (path.startsWith(`/accounts/${ACCOUNT_ID}/balances`)) return json([]);
        return undefined;
      }),
    );
    const { wrapper } = await mountDetail(fetch);
    await flushPromises();

    const star = wrapper.get('[data-testid="account-pin"]');
    expect(star.attributes('aria-pressed')).toBe('false');
    expect(star.attributes('aria-label')).toBe('Показывать на главной');

    await star.trigger('click');
    await flushPromises();

    const patch = fetch.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ isPinned: true });
    expect(star.attributes('aria-pressed')).toBe('true');
    expect(star.attributes('aria-label')).toBe('Убрать с главной');
    wrapper.unmount();
  });

  /*
   * An account a closed month holds keeps its row: the API refuses the delete,
   * and the screen says why and points to the archive, the way it does for an
   * account with transfers. The account stays on the screen.
   */
  it('answers a refused delete of an account in a closed month by pointing to the archive', async () => {
    const fetch = vi.fn(
      apiOf((path, init) => {
        if (path === `/accounts/${ACCOUNT_ID}` && init?.method === 'DELETE')
          return json({ code: 'account_in_snapshot', message: 'Archive the account instead' }, 409);
        if (path === '/accounts') return json([acc(ACCOUNT_ID, 'USD')]);
        if (path.startsWith(`/accounts/${ACCOUNT_ID}/balances`)) return json(journal);
        return undefined;
      }),
    );
    const { wrapper, router } = await mountDetail(fetch);
    await flushPromises();
    toast.mockClear();

    await wrapper.get('[data-testid="account-menu"]').trigger('keydown', { key: 'Enter' });
    await flushPromises();
    const items = [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-item"]')];
    items.find((item) => item.textContent?.trim() === 'Удалить')!.click();
    await flushPromises();
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    const confirm = [...dialog.querySelectorAll<HTMLElement>('button')].find(
      (b) => b.textContent?.trim() === 'Удалить',
    )!;
    confirm.click();
    await flushPromises();

    expect(fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true);
    expect(said(toast)).toContain('Счёт учтён в закрытом месяце. Его можно только архивировать.');
    expect(router.currentRoute.value.path).toBe(`/accounts/${ACCOUNT_ID}`);
    wrapper.unmount();
  });

  it('reloads the account and its journal when the screen is pulled down', async () => {
    const { wrapper } = await mountWith(journal);
    await flushPromises();
    paths.length = 0;
    toast.mockClear();

    await pull(wrapper);

    expect(paths).toContain('/rates/refresh');
    expect(paths).toContain('/accounts');
    expect(paths.some((p) => p.startsWith(`/accounts/${ACCOUNT_ID}/balances`))).toBe(true);
    expect(toast).not.toHaveBeenCalled();
    /* The journal is still there: a refresh re-reads, it does not empty the screen. */
    expect(wrapper.findAll('[data-slot="transaction-row"]').length).toBeGreaterThan(0);
    wrapper.unmount();
  });

  describe('its last twelve months', () => {
    beforeEach(() => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(private tell: (entries: unknown[]) => void) {}
          observe() {
            this.tell([{ contentRect: { width: 390, height: 192 } }]);
          }
          unobserve() {}
          disconnect() {}
        },
      );
    });
    afterEach(() => vi.unstubAllGlobals());

    const slider = (wrapper: Awaited<ReturnType<typeof mountWith>>['wrapper']) =>
      wrapper.get<HTMLInputElement>('input.relief-slider');

    it('opens on this month and says it with its balance to a screen reader', async () => {
      const { wrapper } = await mountWith([
        entry(LATEST, '900', day(1)),
        entry(OLDER, '400', day(5, 2)),
      ]);
      await flushPromises();

      expect(slider(wrapper).element.value).toBe('11');
      expect(slider(wrapper).attributes('aria-label')).toBe('Месяц');
      expect(slider(wrapper).attributes('aria-valuetext')).toContain('900');
      /* The headline says 900 already; the lines over the year say what changed, and from what. */
      const reading = wrapper.get('[data-testid="account-year-reading"]').text();
      expect(reading).toContain('+500,00\u00a0$');
      expect(reading).toContain('Было 400,00\u00a0$');
      expect(reading).not.toContain('900');
      wrapper.unmount();
    });

    it('reads another month everywhere on the screen when the slider is moved', async () => {
      const { wrapper } = await mountWith([
        entry(LATEST, '900', day(1)),
        entry(OLDER, '400', day(5, 2)),
      ]);
      await flushPromises();
      await slider(wrapper).setValue('9');
      await flushPromises();

      expect(wrapper.get('[data-testid="account-year-reading"]').text()).toContain('400');
      expect(wrapper.get('[data-testid="account-year-change"]').text()).toContain('+');
      expect(wrapper.get('[data-testid="account-incoming"]').text()).toContain('400');
      // The headline stays what the account holds now.
      expect(wrapper.get('[data-testid="account-balance"]').text()).not.toContain('400');
      wrapper.unmount();
    });

    it('leaves a month before the first balance empty, and says there was none', async () => {
      const { wrapper } = await mountWith([
        entry(LATEST, '900', day(1)),
        entry(OLDER, '400', day(5, 2)),
      ]);
      await flushPromises();

      await slider(wrapper).setValue('0');
      expect(slider(wrapper).attributes('aria-valuetext')).toContain('остатка ещё не было');
      expect(wrapper.get('[data-testid="account-year-reading"]').text()).toContain(
        'Остатка ещё не было',
      );
      expect(wrapper.find('[data-testid="account-year-change"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('is not drawn for an account with no balances', async () => {
      const { wrapper } = await mountWith([]);
      await flushPromises();

      expect(wrapper.find('[data-testid="account-year"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="account-balance"]').exists()).toBe(true);
      wrapper.unmount();
    });
  });
});

describe('a balance that was written again and had not changed', () => {
  const idOf = (i: number) => `${i}`.repeat(8) + LATEST.slice(8);
  const rows = (wrapper: Awaited<ReturnType<typeof mountWith>>['wrapper']) =>
    wrapper.findAll('[data-slot="transaction-row"]');
  const first = formatDay(isoDay(day(3)), 'ru');

  it('is told as a confirmation without an amount, and several in a row as one', async () => {
    const { wrapper } = await mountWith([
      entry(LATEST, '900', day(20)),
      entry(idOf(1), '900', day(12)),
      entry(idOf(2), '900', day(3)),
      entry(idOf(3), '900', day(18, 1)),
    ]);
    await flushPromises();
    expect(rows(wrapper)).toHaveLength(1);
    const row = wrapper.get(`[data-testid="balance-entry-${LATEST}"]`);
    expect(row.text()).toContain('Остаток подтверждён');
    expect(row.text()).toContain(`3 раза, с ${first}`);
    expect(row.find('[data-slot="amount-lockup"]').exists()).toBe(false);
    expect(row.text()).not.toContain('0,00');
    expect(wrapper.find(`[data-testid="account-day-${isoDay(day(20))}"]`).exists()).toBe(true);
    /* What the month adds up to is as it was. */
    expect(wrapper.get('[data-testid="account-incoming"]').text()).toContain('0');
    wrapper.unmount();
  });

  it('is corrected from its line, the last one of them', async () => {
    const { wrapper } = await mountWith([
      entry(LATEST, '900', day(20)),
      entry(idOf(1), '900', day(12)),
      entry(idOf(3), '900', day(18, 1)),
    ]);
    await flushPromises();
    const row = wrapper.get(`[data-testid="balance-entry-${LATEST}"]`);
    expect(row.element.tagName).toBe('BUTTON');
    await row.trigger('click');
    await flushPromises();
    const sheet = wrapper.findComponent({ name: 'RecordBalanceSheet' });
    expect(sheet.props('open')).toBe(true);
    expect((sheet.props('entry') as { id: string }).id).toBe(LATEST);
    wrapper.unmount();
  });

  it('is not added up with the operations of its day', async () => {
    const { wrapper } = await mountWith([
      entry(LATEST, '900', day(20)),
      entry(idOf(1), '900', day(20, 0, 9)),
      entry(idOf(3), '800', day(18, 1)),
    ]);
    await flushPromises();
    expect(rows(wrapper)).toHaveLength(2);
    expect(wrapper.find('[data-testid="account-day-total"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the note it was written with, and says under it what it was', async () => {
    const { wrapper } = await mountWith([
      entry(LATEST, '900', day(20), { note: 'Сверено с банком' }),
      entry(idOf(3), '900', day(18, 1)),
    ]);
    await flushPromises();
    const row = wrapper.get(`[data-testid="balance-entry-${LATEST}"]`);
    expect(row.get('[data-slot="transaction-row-title"]').text()).toBe('Сверено с банком');
    expect(row.get('[data-slot="transaction-row-category"]').text()).toBe('Остаток подтверждён');
    wrapper.unmount();
  });

  it('counts lines, not entries, behind «show all»', async () => {
    const { wrapper } = await mountWith([
      ...Array.from({ length: 9 }, (_, i) => entry(idOf(i), '900', day(20 - i))),
      entry(OLDER, '900', day(18, 1)),
    ]);
    await flushPromises();
    expect(rows(wrapper)).toHaveLength(1);
    expect(wrapper.find('[data-testid="account-operations-more"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is not told apart from any other balance while amounts are hidden', async () => {
    stillClock();
    giveWidth();
    amountsSwitch(true);
    const read = async (latest: string) => {
      const { wrapper } = await mountWith([
        entry(LATEST, latest, day(20)),
        entry(idOf(1), '700200', day(12)),
        entry(idOf(2), '700200', day(3)),
        entry(idOf(3), '700200', day(18, 1)),
      ]);
      await flushPromises();
      const read = [page(wrapper), rows(wrapper).length];
      expect(leaks(document, [latest])).toEqual([]);
      wrapper.unmount();
      return read;
    };
    const same = await read('700200');
    expect(same[1]).toBe(3);
    expect(same[0]).not.toContain('подтвержд');
    expect(await read('812345')).toEqual(same);
    expect(await read('512678')).toEqual(same);
    vi.unstubAllGlobals();
  });
});

describe('an account while amounts are hidden', () => {
  beforeEach(() => {
    stillClock();
    giveWidth();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is one page whether the month gained or lost, now and a month before', async () => {
    const read = async (amounts: [string, string, string, string]) => {
      const { wrapper } = await mountDetail(
        apiOf((path) => {
          if (path === '/accounts')
            return json([
              acc(ACCOUNT_ID, 'USD', { balance: amounts[0], note: `Держать ${amounts[0]}` }),
            ]);
          if (path.startsWith(`/accounts/${ACCOUNT_ID}/balances`))
            return json(
              journal.map((e, i) => ({ ...e, amount: amounts[i], note: `Стало ${amounts[i]}` })),
            );
          return undefined;
        }),
      );
      await flushPromises();
      const latest = page(wrapper);
      await wrapper.get('[data-testid="month-prev"]').trigger('click');
      await flushPromises();
      const before = page(wrapper);
      const said = wrapper.get('[data-testid="month-steps-said"]').text();
      wrapper.unmount();
      return { latest, before, said };
    };
    const gained = ['98765.43', '1700', '1000', '900'] as const;
    const lost = ['-12', '50000', '60000', '70000.1'] as const;
    amountsSwitch(false);
    expect((await read([...gained])).latest).not.toBe((await read([...lost])).latest);

    amountsSwitch(true);
    const a = await read([...gained]);
    expect(a.said).toMatch(/^\S+ \d{4}\. Сумма скрыта$/);
    expect(await read([...lost])).toEqual(a);
  });

  /* Declaring the same balance again is an operation that moved nothing. */
  it('keeps the place of the ring by the kinds of operations, not by their size', async () => {
    const read = async (declared: string) => {
      const { wrapper } = await mountWith([
        entry(LATEST, declared, day(20)),
        entry(INFLOW_ID, '800', day(10), { origin: 'transfer' }),
        entry('99999999-9999-4999-8999-999999999991', '900', day(20, 1)),
      ]);
      await flushPromises();
      const read = page(wrapper);
      const ring = wrapper.find('[data-testid="account-donut"]').exists();
      wrapper.unmount();
      return { read, ring };
    };
    amountsSwitch(true);
    const same = await read('800');
    expect(same.ring).toBe(true);
    expect(await read('790')).toEqual(same);
    amountsSwitch(false);
    expect((await read('800')).ring).toBe(true);
  });

  it('shows an old card number by its last four digits only', async () => {
    amountsSwitch(false);
    const { wrapper } = await mountDetail(
      apiOf((path) => {
        if (path === '/accounts')
          return json([
            acc(ACCOUNT_ID, 'USD', { kind: 'card', cardNetwork: 'Visa 4111 1111 1111 1234' }),
          ]);
        return path.startsWith(`/accounts/${ACCOUNT_ID}/balances`) ? json(journal) : undefined;
      }),
    );
    await flushPromises();
    expect(wrapper.text()).toContain('Visa •• 1234');
    expect(leaks(document, ['411111111111'])).toEqual([]);
    wrapper.unmount();
  });

  it('is neither archived nor deleted before amounts are shown', async () => {
    const ask = vi.fn();
    const hidden = amountsSwitch(true, ask);
    const fetch = vi.fn(
      apiOf((path, init) => {
        if (init?.method === 'DELETE') return new Response(null, { status: 204 });
        if (init?.method === 'POST' || init?.method === 'PATCH')
          return json(acc(ACCOUNT_ID, 'USD'));
        if (path === '/accounts') return json([acc(ACCOUNT_ID, 'USD')]);
        if (path.startsWith(`/accounts/${ACCOUNT_ID}/balances`)) return json(journal);
        return undefined;
      }),
    );
    const writes = () =>
      fetch.mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET').length;
    const { wrapper } = await mountDetail(fetch);
    await flushPromises();
    const choose = async (name: string) => {
      await wrapper.get('[data-testid="account-menu"]').trigger('keydown', { key: 'Enter' });
      await flushPromises();
      [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-item"]')]
        .find((item) => item.textContent?.trim() === name)!
        .click();
      await flushPromises();
    };
    await choose('В архив');
    await choose('Удалить');
    expect(ask).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(writes()).toBe(0);

    hidden.value = false;
    await choose('В архив');
    expect(writes()).toBe(1);
    wrapper.unmount();
  });
});
