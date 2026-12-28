import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, nextTick, type Component } from 'vue';
import type { VueWrapper } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import AccountDetailPage from '../src/modules/accounts/ui/AccountDetailPage.vue';
import DashboardPage from '../src/modules/dashboard/ui/DashboardPage.vue';
import IncomeSourceFormPage from '../src/modules/income/ui/IncomeSourceFormPage.vue';
import IncomeSourcePage from '../src/modules/income/ui/IncomeSourcePage.vue';
import PlanPage from '../src/modules/plan/ui/PlanPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import MonthResultPage from '../src/modules/savings/ui/MonthResultPage.vue';
import SavingsPage from '../src/modules/savings/ui/SavingsPage.vue';
import TransfersPage from '../src/modules/transfers/ui/TransfersPage.vue';
import { UnsavedNotice } from '../src/modules/unsaved/index.js';
import { OWNER_KEY } from '../src/shared/api/use-api.js';
import { UNSAVED_KEY } from '../src/shared/api/unsaved-writes.js';
import { acc, json, mountAt } from './fixtures/income-mount.js';
import { amountsSwitch, giveWidth, settled, stillClock } from './fixtures/hidden-amounts.js';
import {
  ACC_EUR,
  ACC_USD,
  SOURCE,
  closeApi,
  expense,
  inflow,
  novemberClosed,
  octoberClosed,
} from './fixtures/snapshots.js';

/**
 * «Цвет суммы» of `docs/design/direction.md`, screen by screen: which sign an
 * amount is written with and which colour it is. A screen says what its amount
 * is through `variant`; one that says it wrongly, or not at all, is still a
 * page that looks right to every other test.
 */
const uuid = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const OWNER = uuid(9);
const [SENT, BACK, SAME, MOVED, CAME, WRITTEN, START, PAID] = [1, 2, 3, 4, 5, 6, 7, 8].map(
  uuid,
) as [string, string, string, string, string, string, string, string];

/** What the amounts of a place look like: the sign, the digits, the colour. */
const TONES = {
  'text-inflow': 'inflow',
  'text-outflow': 'outflow',
  'text-positive': 'positive',
  'text-negative': 'negative',
} as const;
function read(where: string): string[] {
  const place = document.querySelector<HTMLElement>(where);
  if (!place) throw new Error(`No ${where} on the screen`);
  const amounts = [...place.querySelectorAll<HTMLElement>('[data-amount]')];
  /* An amount written out as text carries its colour itself. */
  return (amounts.length > 0 ? amounts : [place]).map((el) => {
    const drawn = el.querySelector('[aria-hidden="true"]') ?? el;
    const text = drawn.textContent!.replace(/[\s\uFEFF]/g, '').replace(/,00(?!\d)/, '');
    const tones = Object.entries(TONES).flatMap(([name, tone]) =>
      el.classList.contains(name) ? [tone] : [],
    );
    return `${text} ${tones.join('+') || 'ink'}`;
  });
}

let w: VueWrapper | undefined;
async function open(
  component: Component,
  at: string,
  client?: QueryClient,
  expenses: object[] = [expense],
  accounts?: object[],
) {
  resetDisplayCurrency();
  const entry = (id: string, amount: string, at: string, over = {}) => ({
    id,
    accountId: ACC_USD,
    amount,
    recordedAt: at,
    origin: 'manual',
    transferId: null,
    inflowId: null,
    note: null,
    ...over,
  });
  const moved = (id: string) => ({ origin: 'transfer', transferId: id });
  const api = closeApi(
    {
      snapshots: [
        octoberClosed,
        {
          ...novemberClosed,
          balances: [
            { accountId: ACC_USD, amount: '9000', currency: 'USD' },
            { accountId: ACC_EUR, amount: '1000', currency: 'EUR' },
          ],
          rates: [
            { base: 'EUR', valueInUsd: '1.25' },
            { base: 'RUB', valueInUsd: '0.01' },
          ],
        },
      ],
      inflows: [inflow(CAME, '2026-12-03', '2000'), inflow(PAID, '2026-11-20', '3000')],
      expenses,
      ...(accounts ? { accounts } : {}),
    },
    (path) => {
      if (path.startsWith(`/accounts/${ACC_USD}/balances`))
        return json([
          entry(WRITTEN, '10000', '2026-12-12T12:00:00.000Z'),
          entry(CAME, '9300', '2026-12-10T12:00:00.000Z', { origin: 'inflow', inflowId: CAME }),
          entry(MOVED, '7300', '2026-12-10T10:00:00.000Z', moved(MOVED)),
          /* A day of two transfers and a balance that was confirmed after them. */
          entry(SAME, '8800', '2026-12-08T14:00:00.000Z'),
          entry(BACK, '8800', '2026-12-08T13:00:00.000Z', moved(BACK)),
          entry(SENT, '8500', '2026-12-08T12:00:00.000Z', moved(SENT)),
          entry(START, '9000', '2026-11-10T12:00:00.000Z'),
        ]);
      if (path.startsWith('/transfers'))
        return json([
          {
            id: SENT,
            fromAccountId: ACC_USD,
            toAccountId: ACC_EUR,
            amountSent: '500',
            amountReceived: '400',
            fee: null,
            occurredAt: '2026-12-08T12:00:00.000Z',
            createdAt: '2026-12-08T12:00:00.000Z',
            realisedRate: '0.8',
            note: null,
          },
        ]);
      if (path === '/expense-categories')
        return json([
          { id: expense.categoryId, name: 'Home', icon: null, sortOrder: 0 },
          { id: uuid(2), name: 'Sport', icon: null, sortOrder: 1 },
        ]);
      return undefined;
    },
  );
  const { wrapper } = await mountAt(
    component,
    at,
    api.fetch,
    { global: { provide: { [OWNER_KEY as unknown as string]: () => OWNER } } },
    true,
    client,
  );
  w = wrapper;
  for (let i = 0; i < 4; i++) await settled();
}
/** happy-dom is a wide window until it is told otherwise. */
const width = (px: number) =>
  (
    window as unknown as { happyDOM: { setViewport(v: { width: number }): void } }
  ).happyDOM.setViewport({ width: px });
async function press(id: string) {
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click();
  await settled();
}

/** What was refused while the person was away: an inflow, a balance and a transfer. */
function refused() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const madeAt = Date.parse('2026-12-14T09:00:00.000Z');
  const write = (id: string, mutationKey: string[], variables: object) => ({
    id,
    mutationKey,
    variables: { ownerId: OWNER, ...variables },
    status: 409,
    code: 'x',
    madeAt,
    refusedAt: madeAt + 60_000,
  });
  client.setQueryData(UNSAVED_KEY, [
    write('came', ['inflows', 'create'], {
      input: {
        incomeSourceId: SOURCE,
        amount: '500',
        currency: 'USD',
        receivedOn: '2026-12-13',
        accountId: ACC_USD,
        note: null,
      },
    }),
    write('lies', ['accounts', 'record-balance'], {
      id: ACC_USD,
      input: { amount: '1520', recordedAt: '2026-12-13T09:00:00.000Z', note: null },
    }),
    write('moved', ['transfers', 'create'], {
      input: {
        fromAccountId: ACC_USD,
        toAccountId: ACC_EUR,
        amountSent: '110',
        amountReceived: '95',
        note: null,
      },
    }),
  ]);
  return client;
}

const Account = { render: () => h(AccountDetailPage, { accountId: ACC_USD }) };
const SCREENS: Record<string, () => Promise<unknown>> = {
  Home: () => open(DashboardPage, '/'),
  /* 9000 $ and 1000 € lay there on 8 December, so 100 $ of the 125 $ planned have gone, and the
     125 $ of the rent are still ahead. */
  'Home with fresh balances': () => {
    const fresh = '2026-12-15T08:00:00.000Z';
    return open(DashboardPage, '/', undefined, undefined, [
      acc(ACC_USD, 'USD', { balance: '8900', balanceRecordedAt: fresh }),
      acc(ACC_EUR, 'EUR', { balance: '1000', balanceRecordedAt: fresh }),
    ]);
  },
  'a day of the calendar': async () => {
    await open(DashboardPage, '/');
    await press('dash-day-2027-01-05');
  },
  'the income of the Plan': () => open(PlanPage, '/plan'),
  'the expenses of the Plan': () => open(PlanPage, '/plan?tab=expenses'),
  'the categories on a phone': async () => {
    width(390);
    /* There is something to choose from only with a second one. */
    const gym = { ...expense, id: uuid(1), categoryId: uuid(2), currency: 'USD' };
    await open(PlanPage, '/plan?tab=expenses', undefined, [expense, gym]);
    await press('expenses-filter');
  },
  'a source': () => open(IncomeSourcePage, `/plan/income/${SOURCE}`),
  'the form of a source': () => open(IncomeSourceFormPage, `/plan/income/${SOURCE}/edit`),
  'the table of Итоги': () => open(SavingsPage, '/goals?tab=results'),
  'Итоги on a phone': async () => {
    width(390);
    await open(SavingsPage, '/goals?tab=results');
  },
  'a closed month': () => open(MonthResultPage, '/results/2026-11'),
  'an account': () => open(Account, `/accounts/${ACC_USD}`),
  'the transfers': () => open(TransfersPage, '/transfers'),
  'what was not saved': async () => {
    await open(UnsavedNotice, '/', refused());
    await press('unsaved-notice');
  },
};

const id = (testid: string) => `[data-testid="${testid}"]`;
const written = (row: string) => `${id(`unsaved-row-${row}`)} span.font-mono`;
/** The screen, the amount on it, where it stands, and how it is written there. */
const AMOUNTS: [string, string, string, string[]][] = [
  ['Home', 'all the money', id('capital-total'), ['$11375 ink']],
  [
    'Home',
    'what was put aside, and rates that moved nothing',
    id('dash-since'),
    ['+$1125 positive', '$0 ink'],
  ],
  ['Home', 'what the plan leaves free', id('vessel-headline'), ['$0 ink']],
  ['Home', 'what goes to the charges', id('vessel-charges'), ['$125 ink']],
  ['Home with fresh balances', 'what is missing', id('vessel-headline'), ['$100 ink']],
  ['Home with fresh balances', 'what has gone', id('vessel-gone'), ['−$100 outflow']],
  ['Home with fresh balances', 'the plan it is of', id('vessel-plan'), ['$125 ink']],
  ['Home', 'the next payday', id('dash-payday'), ['+$3000 inflow']],
  ['Home', 'the change of last month', id('dash-saved-amount'), ['−$500 negative']],
  [
    'a day of the calendar',
    'a payday and a charge',
    id('dash-day'),
    ['+$3000 inflow', '−€100 outflow'],
  ],
  ['the income of the Plan', 'the month', id('income-net'), ['+$3000 inflow']],
  ['the income of the Plan', 'a source', id(`source-row-${SOURCE}`), ['+$3000 inflow']],
  ['the expenses of the Plan', 'the month', id('expenses-planned'), ['−$125 outflow']],
  ['the expenses of the Plan', 'an expense', id(`expense-row-${expense.id}`), ['−€100EUR outflow']],
  [
    'the expenses of the Plan',
    'the plan of the month',
    id('plan-remainder-caption'),
    ['−$125 outflow', '+$3000 inflow'],
  ],
  [
    'the categories on a phone',
    'the share of one',
    id(`expenses-share-${expense.categoryId}`),
    ['−$125 outflow'],
  ],
  ['a source', 'what it brings', id('source-net-monthly'), ['+$3000 inflow']],
  ['a source', 'a receipt', id(`inflow-row-${CAME}`), ['+$2000 inflow']],
  ['the form of a source', 'what it will bring', id('source-net'), ['+$3000 inflow']],
  ['the table of Итоги', 'the change', id('results-table-saved'), ['−$500 negative']],
  ['the table of Итоги', 'the rates', id('results-table-rates'), ['+$50 positive']],
  ['the table of Итоги', 'what came', id('results-table-inflows'), ['+$5000 inflow']],
  ['the table of Итоги', 'what left', id('results-table-outflows'), ['−$5500 outflow']],
  ['the table of Итоги', 'what lay there', id('results-table-capital'), ['$10250 ink']],
  ['Итоги on a phone', 'the change', id('results-month'), ['−$500 negative']],
  ['a closed month', 'what lay there', id('month-now'), ['$10250 ink']],
  ['a closed month', 'the change', id('month-saved'), ['−$500 negative']],
  ['a closed month', 'what came', id('month-inflows'), ['+$5000 inflow']],
  ['a closed month', 'what left', id('month-outflows'), ['−$5500 outflow']],
  ['a closed month', 'the plan it is measured by', id('month-plan'), ['$1500 ink']],
  ['an account', 'the balance', id('account-balance'), ['$10000 ink']],
  ['an account', 'a balance written down', id(`balance-entry-${WRITTEN}`), ['+$700 positive']],
  ['an account', 'an inflow', id(`balance-entry-${CAME}`), ['+$2000 inflow']],
  ['an account', 'a transfer from it', id(`balance-entry-${MOVED}`), ['−$1500 ink']],
  ['an account', 'a transfer to it', id(`balance-entry-${BACK}`), ['+$300 ink']],
  [
    'an account',
    'a day of an inflow and a transfer',
    `${id('account-day-2026-12-10')} ${id('account-day-total')}`,
    ['+$500 positive'],
  ],
  [
    'an account',
    'a day of transfers and a confirmed balance',
    `${id('account-day-2026-12-08')} ${id('account-day-total')}`,
    ['−$200 ink'],
  ],
  ['an account', 'what came in the month', id('account-incoming'), ['+$3000 inflow']],
  ['an account', 'what left in the month', id('account-outgoing'), ['−$2000 outflow']],
  ['the transfers', 'both sides of one', id(`transfer-${SENT}`), ['−$500 ink', '+€400 ink']],
  ['what was not saved', 'an inflow', written('came'), ['+$500 inflow']],
  ['what was not saved', 'a balance', written('lies'), ['$1520 ink']],
  ['what was not saved', 'a transfer', written('moved'), ['$110 ink']],
];

describe('the sign and the colour of an amount', () => {
  beforeEach(() => {
    stillClock(new Date('2026-12-15T09:00:00.000Z'));
    giveWidth();
  });
  afterEach(() => {
    w?.unmount();
    w = undefined;
    document.body.innerHTML = '';
    width(1024);
    vi.unstubAllGlobals();
  });

  it.each(AMOUNTS)('%s: %s', async (screen, _, where, looks) => {
    const hidden = amountsSwitch(false);
    await SCREENS[screen]!();
    expect(read(where)).toEqual(looks);

    /* Hidden, every one of them is the same ink mask. */
    hidden.value = true;
    await nextTick();
    const masks = read(where);
    expect(masks).toHaveLength(looks.length);
    for (const mask of masks) expect(mask).toMatch(/^[^+−]*••••[^+−]* ink$/);
  });
});
