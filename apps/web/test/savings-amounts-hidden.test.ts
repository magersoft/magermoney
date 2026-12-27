import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Component } from 'vue';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { leaks } from '@magermoney/ui/test/leaks';
import AssetFormPage from '../src/modules/assets/ui/AssetFormPage.vue';
import AssetPage from '../src/modules/assets/ui/AssetPage.vue';
import GoalFormPage from '../src/modules/goals/ui/GoalFormPage.vue';
import GoalPage from '../src/modules/goals/ui/GoalPage.vue';
import CloseMonthPage from '../src/modules/savings/ui/CloseMonthPage.vue';
import MonthResultPage from '../src/modules/savings/ui/MonthResultPage.vue';
import SavingsPage from '../src/modules/savings/ui/SavingsPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { json, mountAt } from './fixtures/income-mount.js';
import { amountsSwitch, giveWidth, screen, stillClock } from './fixtures/hidden-amounts.js';
import {
  ACC_EUR,
  ACC_OLD,
  ACC_USD,
  NOVEMBER_ID,
  accountsNow,
  budget,
  closeApi,
  inflow,
  novemberClosed,
  octoberClosed,
  septemberLegacy,
} from './fixtures/snapshots.js';

/**
 * TASK-119: goals, assets, Итоги and the close while amounts are hidden. As on
 * the Plan, one screen is drawn for several sets of amounts, and hidden they
 * all have to come out the same.
 */
const uuid = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const [CAR, TRIP, FLAT, BIKE, FIRST, LAST] = [1, 2, 3, 4, 5, 6].map(uuid) as [
  string,
  string,
  string,
  string,
  string,
  string,
];

interface Told {
  /** What is on the accounts, before and now, and what a sheet month held. */
  then: string;
  now: string;
  sheet: string;
  /** What the goal wants, and whether the server has seen it reached. */
  target: string;
  achieved: boolean;
  /** What the bike cost and what it is worth. */
  price: string;
  worth: string;
  /** What the account closed since October held on its last day. */
  left: string;
  euro: string;
}
const LONG = '7654321.09';
const PRICE = '8765432.1';
const [TARGET, COST] = ['1234567.8', '987654.32'];
const SHEET = '6543210.5';
/** What both accounts come to today, with 12.5 euros at 1.25 beside the dollars. */
const TODAY = '7654336.71';
const KNOWN = [LONG, TODAY, PRICE, TARGET, COST, SHEET];
const gained: Told = {
  then: '12.5',
  now: LONG,
  sheet: SHEET,
  target: TARGET,
  achieved: true,
  price: COST,
  worth: PRICE,
  left: '650000',
  euro: '1.1',
};
const lost: Told = {
  then: LONG,
  now: '-12.5',
  sheet: '9000000',
  target: '35000000',
  achieved: false,
  price: PRICE,
  worth: '900000',
  left: '0',
  euro: '1.3',
};
/** On its way, so its forecast is a day; the other two have only a reason for having none. */
const growing: Told = { ...gained, then: '3000000', target: '9000000', achieved: false };
const nothing: Told = {
  then: '0',
  now: '0',
  sheet: '0',
  target: '1',
  achieved: false,
  price: '1',
  worth: '1',
  left: '0',
  euro: '1.2',
};

function world(of: Told, closing = false) {
  const goal = (id: string, name: string, over = {}) => ({
    id,
    name,
    icon: null,
    color: null,
    targetAmount: of.target,
    currency: 'USD',
    targetDate: '2028-05-01',
    achievedAt: null,
    archivedAt: null,
    sortOrder: 0,
    ...over,
  });
  const asset = (id: string, name: string, over = {}) => ({
    id,
    name,
    icon: null,
    color: null,
    currency: 'USD',
    countsInTotal: true,
    acquiredOn: '2024-03-02',
    purchasePrice: of.price,
    archivedAt: null,
    value: of.worth,
    valuedOn: '2026-09-01',
    ...over,
  });
  const entry = (id: string, amount: string, recordedAt: string) => ({
    id,
    accountId: ACC_USD,
    amount,
    recordedAt,
    origin: 'manual',
    transferId: null,
    inflowId: null,
    note: null,
  });
  const usd = (amount: string) => ({ accountId: ACC_USD, amount, currency: 'USD' });
  const eur = (amount: string) => ({ accountId: ACC_EUR, amount, currency: 'EUR' });
  const sheet = (amount: string) => ['USD', 'EUR', 'RUB'].map((currency) => ({ currency, amount }));
  const rates = [
    { base: 'EUR', valueInUsd: of.euro },
    { base: 'RUB', valueInUsd: '0.01' },
  ];
  const snapshots = [
    {
      ...septemberLegacy,
      id: uuid(7),
      month: '2025-12',
      takenOn: null,
      comment: `В начале ${of.sheet}`,
      totals: sheet(of.then),
    },
    { ...septemberLegacy, comment: `Было ${of.then}`, totals: sheet(of.sheet) },
    {
      ...octoberClosed,
      comment: null,
      balances: [
        usd(of.then),
        eur(of.now),
        { accountId: ACC_OLD, amount: of.left, currency: 'USD' },
      ],
    },
    {
      ...novemberClosed,
      comment: `Осталось ${of.now}`,
      plannedOutgoUsd: of.then.replace('-', ''),
      balances: [usd(of.now), eur(of.then)],
      rates,
    },
  ];
  const routes: Record<string, unknown> = {
    '/goals': [
      goal(CAR, 'Машина', { achievedAt: of.achieved ? '2026-11-20T10:00:00.000Z' : null }),
      goal(TRIP, 'Поездка', { targetAmount: of.price, targetDate: null }),
    ],
    '/assets': [
      asset(BIKE, 'Велосипед'),
      asset(FLAT, 'Гараж', { purchasePrice: null, countsInTotal: false, value: of.price }),
    ],
    [`/assets/${BIKE}/valuations`]: [
      { id: LAST, assetId: BIKE, value: of.worth, valuedOn: '2026-09-01' },
      { id: FIRST, assetId: BIKE, value: of.price, valuedOn: '2025-01-15' },
    ],
    [`/accounts/${ACC_USD}/balances`]: [
      entry(LAST, of.now, '2026-12-10T09:00:00.000Z'),
      entry(FIRST, of.then, '2026-09-10T09:00:00.000Z'),
    ],
  };
  return {
    data: {
      snapshots: closing ? snapshots.slice(0, 3) : snapshots,
      accounts: [
        { ...accountsNow[0]!, balance: of.now, goalId: CAR },
        { ...accountsNow[1]!, balance: of.then, goalId: TRIP },
        /* Closed after October: whether it left with money on it is an amount too. */
        { ...accountsNow[2]!, archivedAt: '2026-11-20T00:00:00.000Z' },
      ],
      budgets: [{ ...budget, monthlyLimit: of.then.replace('-', '') }],
      inflows: [inflow(uuid(8), '2026-11-20', of.now === '0' ? '1' : '5000000')],
    },
    routes,
  };
}

let w: VueWrapper | undefined;
let writes: string[];
let asked: number;
const ask = () => void asked++;
type Locale = 'ru' | 'en';

async function open(
  component: Component,
  at: string,
  told: { data: Parameters<typeof closeApi>[0]; routes: Record<string, unknown> } = world(gained),
  locale: Locale = 'ru',
) {
  resetDisplayCurrency();
  const api = closeApi(told.data, (path, init) => {
    if (init?.method && init.method !== 'GET') {
      writes.push(`${init.method} ${path}`);
      return json({ error: { code: 'refused', message: 'no' } }, 500);
    }
    const body = told.routes[path.split('?')[0]!];
    return body ? json(body) : undefined;
  });
  const opened = await mountAt(component, at, api.fetch, {}, true, undefined, locale);
  w = opened.wrapper;
  for (let i = 0; i < 4; i++) await flushPromises();
  return opened;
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
async function type(id: string, value: string) {
  const field = find(id) as HTMLInputElement;
  field.value = value;
  field.dispatchEvent(new Event('input'));
  await flushPromises();
}
async function submit(within: HTMLElement) {
  const form = within.closest('form') ?? within.querySelector('form')!;
  form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  await flushPromises();
}
const text = () => document.body.textContent!.replace(/\s+/g, ' ');

beforeEach(() => {
  writes = [];
  asked = 0;
  stillClock(new Date('2026-12-15T09:00:00.000Z'));
  giveWidth();
});
afterEach(() => {
  close();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const GOAL = `/goals/${CAR}`;
const ASSET = `/assets/${BIKE}`;
const RETAKE = `/close?retake=${NOVEMBER_ID}`;
/** The screen, what stays readable on it, and whether November is still to be closed. */
const SCREENS: [string, Component, string, readonly string[], boolean?][] = [
  ['the goals', SavingsPage, '/goals', ['Машина', 'Поездка']],
  ['one goal and its account', GoalPage, GOAL, ['Машина', 'Main', '2028']],
  ['the form of a goal', GoalFormPage, `${GOAL}/edit`, []],
  ['the assets', SavingsPage, '/goals?tab=assets', ['Велосипед', 'Гараж']],
  ['one asset and its valuations', AssetPage, ASSET, ['Велосипед', '2025']],
  ['the form of an asset', AssetFormPage, `${ASSET}/edit`, []],
  ['Итоги', SavingsPage, '/goals?tab=results', ['2025', '2026']],
  ['a closed month', MonthResultPage, '/results/2026-11', ['2026']],
  ['a month from the sheet', MonthResultPage, '/results/2026-09', ['2026']],
  ['the balances before a close', CloseMonthPage, '/close', ['Main', 'Euro savings'], true],
  ['the result before a close', CloseMonthPage, '/close?step=result', [], true],
  ['the result before a retake', CloseMonthPage, `${RETAKE}&step=result`, []],
];

describe.each(['ru', 'en'] as const)('savings while amounts are hidden (%s)', (locale) => {
  it.each(SCREENS)(
    '%s: one page whatever the amounts are',
    async (_, component, at, names, closing) => {
      const read = async (told: Told) => {
        await open(component, at, world(told, closing), locale);
        const seen = { screen: screen(), found: leaks(document, KNOWN), text: text() };
        close();
        return seen;
      };
      amountsSwitch(false);
      const shown = await read(gained);
      expect(shown.found).not.toEqual([]);
      expect((await read(lost)).screen).not.toBe(shown.screen);

      amountsSwitch(true);
      const hidden = await read(gained);
      expect(hidden.found).toEqual([]);
      expect(hidden.screen).toContain('••••');
      for (const name of names) expect(hidden.text).toContain(name);
      for (const told of [lost, growing, nothing])
        expect((await read(told)).screen).toBe(hidden.screen);
    },
  );
});

/** happy-dom is 1024 px wide, where Итоги are a table. */
const width = (px: number) =>
  (
    window as unknown as { happyDOM: { setViewport(v: { width: number }): void } }
  ).happyDOM.setViewport({ width: px });

describe.each([
  ['a list on a phone', 390, 'row-group'],
  ['a table on a wide window', 1440, 'results-table'],
] as const)('Итоги as %s while amounts are hidden', (_, px, there) => {
  beforeEach(() => width(px));
  afterEach(() => width(1024));

  it.each(['', '&month=2026-10', '&month=2026-09', '&month=2025-12'])(
    'are one page whatever the amounts are (%s)',
    async (month) => {
      const read = async (told: Told) => {
        await open(SavingsPage, `/goals?tab=results${month}`, world(told));
        const seen = { screen: screen(), found: leaks(document, KNOWN) };
        close();
        return seen;
      };
      amountsSwitch(false);
      expect((await read(gained)).screen).toContain(there);
      amountsSwitch(true);
      const hidden = await read(gained);
      expect(hidden.found).toEqual([]);
      for (const told of [lost, growing, nothing])
        expect((await read(told)).screen).toBe(hidden.screen);
    },
  );

  it('leaves neither a bar, nor the scale, nor the word for the best month', async () => {
    const hidden = amountsSwitch(false);
    /* October lost what November and the sheet did not: a best month, and a zero in the middle. */
    await open(SavingsPage, '/goals?tab=results', world(growing));
    const tells = ['[data-below]', '[data-testid=results-month-best]', '[data-testid=results-bar]'];
    const count = () => tells.map((s) => document.querySelectorAll(s).length);
    const before = count();
    expect(before.every((n) => n > 0)).toBe(true);
    expect(find('results-list-scale')!.textContent!.trim()).not.toBe('');
    const rooms = () => document.querySelectorAll('[data-slot=saved-bar]').length;
    const room = rooms();

    hidden.value = true;
    await flushPromises();
    expect(count()).toEqual([0, 0, 0]);
    expect(find('results-list-scale')!.textContent!.trim()).toBe('');
    /* The room of every bar stays, and there is nothing in it, the zero included. */
    expect(rooms()).toBe(room);
    for (const bar of document.querySelectorAll('[data-slot=saved-bar]'))
      expect(bar.children).toHaveLength(0);

    hidden.value = false;
    await flushPromises();
    expect(count()).toEqual(before);
  });

  it('are still read month by month and opened, without a figure said', async () => {
    amountsSwitch(true);
    const { router } = await open(SavingsPage, '/goals?tab=results');
    await press('month-prev');
    await press('month-prev');
    expect(find('results-reading-month')!.textContent).toBe('Сентябрь');
    expect(find('results-reading-sheet')!.textContent).toBe('из таблицы');
    expect(find('month-steps-said')!.textContent).toBe('Сентябрь 2026: Сумма скрыта');
    expect(leaks(document, KNOWN)).toEqual([]);
    await press('results-open-month');
    expect(router.currentRoute.value.fullPath).toBe('/results/2026-09');
  });
});

describe('what is hidden while it is open', () => {
  it('leaves nothing of the columns of the year, and gives them back', async () => {
    const hidden = amountsSwitch(false);
    await open(SavingsPage, '/goals?tab=results');
    expect(document.querySelectorAll('[data-testid=results-bar]')).toHaveLength(12);
    hidden.value = true;
    await flushPromises();
    expect(document.querySelectorAll('[data-testid=results-bar]')).toHaveLength(0);
    expect(document.querySelector('[data-slot=hidden-figure]')!.getAttribute('aria-label')).toMatch(
      /^Отложено по месяцам за 2026\. Сумма скрыта$/,
    );
    expect(leaks(document, KNOWN)).toEqual([]);
    hidden.value = false;
    await flushPromises();
    expect(document.querySelectorAll('[data-testid=results-bar]')).toHaveLength(12);
  });

  it('says nothing of a target or a price that cannot be saved', async () => {
    const hidden = amountsSwitch(false, ask);
    for (const [component, at, field, form, words] of [
      [GoalFormPage, '/goals/new', 'goal-target', 'goal-form', 'Проверьте сумму'],
      [AssetFormPage, '/assets/new', 'asset-price', 'asset-form', 'Проверьте сумму'],
    ] as const) {
      hidden.value = false;
      await open(component, at);
      const input = find(field)!.querySelector('input')!;
      input.value = '1,2,3';
      input.dispatchEvent(new Event('input'));
      await flushPromises();
      expect(text()).toContain(words);
      expect(find(field)!.dataset.invalid).toBe('true');
      hidden.value = true;
      await flushPromises();
      expect(text()).not.toContain(words);
      expect(find(field)!.dataset.invalid).toBeUndefined();
      await submit(find(form)!);
      close();
    }
    expect(asked).toBe(2);
    expect(writes).toEqual([]);
  });

  it('keeps the comment of a close as a draft, off the page', async () => {
    const hidden = amountsSwitch(false);
    await open(CloseMonthPage, '/close?step=result', world(gained, true));
    const draft = `Премия ${LONG}. `.repeat(20);
    await type('close-comment', draft);
    find('close-comment')!.focus();
    hidden.value = true;
    await flushPromises();
    expect(find('close-comment')).toBeNull();
    /* The label stays and names what stands in for the field, which has the focus the field had. */
    const standIn = document.querySelector<HTMLButtonElement>('[data-slot=hidden-field]')!;
    expect(document.activeElement).toBe(standIn);
    expect(standIn.labels[0]!.textContent).toContain('Комментарий');
    expect(leaks(document, KNOWN)).toEqual([]);
    /* How much room is left says how long the comment is. */
    expect(document.querySelector('[aria-live=polite].tabular-nums')).toBeNull();
    hidden.value = false;
    await flushPromises();
    expect((find('close-comment') as HTMLTextAreaElement).value).toBe(draft);
    expect(document.activeElement).toBe(find('close-comment'));
  });

  it('has one place for the comment of a close, whether there is one or not', async () => {
    const hidden = amountsSwitch(false);
    const seen: string[] = [];
    for (const comment of ['', 'Премия', `Премия ${LONG}. `.repeat(20)]) {
      hidden.value = false;
      await open(CloseMonthPage, '/close?step=result', world(gained, true));
      await type('close-comment', comment);
      hidden.value = true;
      await flushPromises();
      seen.push(text());
      close();
    }
    expect(seen[0]).toContain('Комментарий');
    expect(new Set(seen).size).toBe(1);
  });

  it.each([
    ['Итоги', SavingsPage, '/goals?tab=results', false],
    ['a goal', GoalPage, GOAL, false],
    ['a closed month', MonthResultPage, '/results/2026-11', false],
    ['a close', CloseMonthPage, '/close?step=result', true],
  ] as const)('%s stays hidden in another language', async (_, component, at, closing) => {
    amountsSwitch(true);
    await open(component, at, world(gained, closing));
    const russian = text();
    (w!.vm.$i18n as unknown as { locale: string }).locale = 'en';
    await flushPromises();
    expect(text()).not.toBe(russian);
    expect(text()).toContain('••••');
    expect(leaks(document, KNOWN)).toEqual([]);
  });

  it('stays hidden from step to step of a close and back', async () => {
    amountsSwitch(true);
    const { router } = await open(CloseMonthPage, '/close', world(gained, true));
    const first = text();
    await press('close-next');
    expect(router.currentRoute.value.query.step).toBe('result');
    expect(find('close-now')!.textContent).toContain('••••');
    expect(leaks(document, KNOWN)).toEqual([]);
    router.back();
    await vi.waitFor(() => expect(router.currentRoute.value.query.step).toBeUndefined());
    await flushPromises();
    expect(text()).toBe(first);
    expect(leaks(document, KNOWN)).toEqual([]);
  });
});

describe('what savings write', () => {
  /** What each action is behind, and the button that finishes it when there is a question in between. */
  const ACTIONS: [string, Component, string, string, string?][] = [
    ['lets an account go', GoalPage, GOAL, `goal-release-${ACC_USD}`],
    ['deletes a goal', GoalPage, GOAL, 'goal-delete', 'goal-delete-confirm'],
    [
      'drops a valuation',
      AssetPage,
      ASSET,
      `valuation-remove-${FIRST}`,
      'valuation-remove-confirm',
    ],
    ['deletes an asset', AssetPage, ASSET, 'asset-delete', 'asset-delete-confirm'],
    ['closes a month', CloseMonthPage, '/close?step=result', 'close-submit'],
    ['retakes a month', CloseMonthPage, `${RETAKE}&step=result`, 'close-submit'],
  ];
  it.each(ACTIONS)('%s only once the amounts are shown', async (_, component, at, act, yes) => {
    const hidden = amountsSwitch(true, ask);
    await open(component, at, world(gained, at === '/close?step=result'));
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
    await flushPromises();
    await press(act);
    if (yes) await press(yes);
    expect(writes).toHaveLength(1);
  });

  it('links an account to a goal only once the amounts are shown', async () => {
    const hidden = amountsSwitch(true, ask);
    const free = world(gained);
    free.data.accounts[1]!.goalId = null;
    await open(GoalPage, GOAL, free);
    await press('goal-link-open');
    expect(find('link-account-sheet')!.textContent).toContain('Euro savings');
    await press(`link-account-${ACC_EUR}`);
    expect(asked).toBe(1);
    expect(writes).toEqual([]);
    hidden.value = false;
    await press(`link-account-${ACC_EUR}`);
    expect(writes).toEqual([`PATCH /accounts/${ACC_EUR}`]);
  });

  it('writes a valuation only once it is shown, and says nothing of a missing one', async () => {
    const hidden = amountsSwitch(false, ask);
    await open(AssetPage, ASSET);
    await press('asset-revalue-open');
    const inSheet = (what: string) => find('valuation-sheet')!.querySelector<HTMLElement>(what);
    const worth = () => inSheet('[data-slot="quick-action-amount"] :is(input, button)');
    const save = async () => {
      inSheet('[data-slot="quick-action-confirm"]')!.click();
      await flushPromises();
    };
    await save();
    const wrong = 'Оценка должна быть больше нуля';
    expect(text()).toContain(wrong);
    expect(worth()!.getAttribute('aria-invalid')).toBe('true');
    hidden.value = true;
    await flushPromises();
    expect(text()).not.toContain(wrong);
    expect(worth()!.getAttribute('aria-invalid')).not.toBe('true');
    await save();
    expect(asked).toBe(1);
    expect(writes).toEqual([]);

    hidden.value = false;
    await flushPromises();
    await new DOMWrapper(worth()!).setValue('800');
    hidden.value = true;
    await flushPromises();
    await save();
    expect(writes).toEqual([]);
    hidden.value = false;
    await flushPromises();
    expect((worth() as HTMLInputElement).value).toBe('800');
    await save();
    expect(writes).toEqual([`POST ${ASSET}/valuations`]);
  });

  it('retakes with a reason, and does not tell by the button that there is none', async () => {
    const hidden = amountsSwitch(false, ask);
    await open(CloseMonthPage, `${RETAKE}&step=result`);
    const button = () => find('close-submit') as HTMLButtonElement;
    await type('close-comment', '');
    expect(button().disabled).toBe(true);
    hidden.value = true;
    await flushPromises();
    expect(button().disabled).toBe(false);
    await press(button());
    expect(asked).toBe(1);
    hidden.value = false;
    await flushPromises();
    expect(button().disabled).toBe(true);
    expect(writes).toEqual([]);
  });
});
