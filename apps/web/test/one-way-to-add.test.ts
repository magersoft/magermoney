import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Component } from 'vue';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import PlanPage from '../src/modules/plan/ui/PlanPage.vue';
import SavingsPage from '../src/modules/savings/ui/SavingsPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { sourceDto } from './fixtures/income.js';
import { apiOf, cur, json, mountAt } from './fixtures/income-mount.js';
import { novemberClosed } from './fixtures/snapshots.js';

/**
 * P-5: one way to add on the open screen. Filled, it is the bar's «Добавить»;
 * with nothing there yet it is the button in the middle, and the bar has none.
 * The "+" of the navigation records what happened and is not one of them.
 */
const uuid = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const period = { activeFrom: '2020-01-01', activeTo: null };
const FILLED: Record<string, unknown[]> = {
  '/income-sources': [
    { ...sourceDto, currency: 'EUR', grossAmount: '2700', taxRate: '0', commissionRate: '0' },
  ],
  '/expense-categories': [{ id: uuid(1), name: 'Home', icon: null, sortOrder: 0 }],
  '/expenses': [
    {
      id: uuid(2),
      categoryId: uuid(1),
      name: 'Rent',
      amount: '950',
      currency: 'EUR',
      period: 'monthly',
      billingDay: 1,
      billingMonth: null,
      isEssential: true,
      ...period,
    },
  ],
  '/budgets': [
    { id: uuid(3), name: 'Food', icon: null, monthlyLimit: '400', currency: 'EUR', ...period },
  ],
  '/goals': [
    {
      id: uuid(4),
      name: 'Flat',
      icon: null,
      color: null,
      targetAmount: '6000',
      currency: 'EUR',
      targetDate: null,
      achievedAt: null,
      archivedAt: null,
      sortOrder: 0,
    },
  ],
  '/assets': [
    {
      id: uuid(5),
      name: 'Bike',
      icon: null,
      color: null,
      currency: 'EUR',
      countsInTotal: true,
      acquiredOn: '2024-03-02',
      purchasePrice: '900',
      archivedAt: null,
      value: '700',
      valuedOn: '2026-09-01',
    },
  ],
};

const TABS: [string, Component, string, string, string][] = [
  ['income', PlanPage, '/plan', '/income-sources', 'Добавить источник дохода'],
  ['expenses', PlanPage, '/plan?tab=expenses', '/expenses', 'Добавить расход'],
  ['budgets', PlanPage, '/plan?tab=budgets', '/budgets', 'Добавить бюджет'],
  ['goals', SavingsPage, '/goals', '/goals', 'Добавить цель'],
  ['assets', SavingsPage, '/goals?tab=assets', '/assets', 'Добавить актив'],
];

let w: VueWrapper | undefined;
const open = async (screen: Component, at: string, data: Record<string, unknown[]>) => {
  resetDisplayCurrency();
  const api = apiOf((path) => {
    const body = data[path.split('?')[0]!];
    return body ? json(body) : undefined;
  });
  w = (await mountAt(screen, at, api, {}, true)).wrapper;
  await flushPromises();
};
const bar = () =>
  [...document.querySelectorAll('header button')].filter((b) =>
    /-add$/.test(b.getAttribute('data-testid') ?? ''),
  );
/** Whatever leads to a form of something new, on the screen itself. */
const inside = () => [...document.querySelectorAll('main a[href$="/new"]')];

const norm = (id: string) =>
  document.querySelector(`[data-testid="${id}"]`)?.textContent?.replace(/\s+/g, ' ').trim();

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27T09:00:00') }));
afterEach(() => {
  w?.unmount();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('one way to add on the open screen', () => {
  it.each(TABS)('%s: filled, it is in the bar', async (_, screen, at, _list, name) => {
    await open(screen, at, FILLED);
    expect(bar().map((b) => b.getAttribute('aria-label'))).toEqual([name]);
    expect(inside()).toEqual([]);
  });

  it.each(TABS)('%s: empty, it is in the middle', async (_, screen, at, list) => {
    await open(screen, at, {
      ...FILLED,
      [list]: [],
    });
    expect(bar()).toEqual([]);
    expect(inside()).toHaveLength(1);
  });

  it('follows the tab from an empty list to a filled one and back', async () => {
    await open(PlanPage, '/plan?tab=expenses', { ...FILLED, '/budgets': [] });
    const seen = async (tab: string) => {
      document.querySelector<HTMLElement>(`[data-value="${tab}"]`)!.click();
      await flushPromises();
      return [bar()[0]?.getAttribute('aria-label') ?? null, inside().length];
    };
    expect(await seen('budgets')).toEqual([null, 1]);
    expect(await seen('income')).toEqual(['Добавить источник дохода', 0]);
    expect(await seen('budgets')).toEqual([null, 1]);
    expect(await seen('expenses')).toEqual(['Добавить расход', 0]);
  });

  it('is none in the bar on Итоги, whatever was open before', async () => {
    await open(SavingsPage, '/goals', FILLED);
    expect(bar()).toHaveLength(1);
    document.querySelector<HTMLElement>('[data-value="results"]')!.click();
    await flushPromises();
    expect(bar()).toEqual([]);
  });

  it('shows how to add the first expense and where to find existing budgets', async () => {
    await open(PlanPage, '/plan?tab=expenses', { ...FILLED, '/expenses': [] });
    expect([bar().length, inside().length]).toEqual([0, 1]);
    expect(norm('expenses-empty')).toContain('«Бюджеты»');
    expect(norm('expenses-blocks')).toBeUndefined();
    expect(norm('expenses-planned')).toBeUndefined();
    expect(norm('plan-remainder-caption')).toContain('Расходы и бюджеты');
    expect(norm('plan-remainder-rule')!.replace(/\s/g, '')).toContain('2300,00');
    document.querySelector<HTMLElement>('[data-value="budgets"]')!.click();
    await flushPromises();
    expect(norm('budget-row-' + uuid(3))).toContain('Food');
  });

  it('keeps the bar’s when everything there has ended', async () => {
    const ended = (FILLED['/expenses'] as object[]).map((e) => ({ ...e, activeTo: '2021-01-01' }));
    await open(PlanPage, '/plan?tab=expenses', { ...FILLED, '/expenses': ended, '/budgets': [] });
    expect([bar().length, inside().length]).toEqual([1, 0]);
    expect(norm('expenses-empty-month')).toBe('Сейчас ни один расход не действует.');
  });
});

describe('what the plan leaves', () => {
  it('dates the remainder when only a different ledger needs conversion', async () => {
    await open(PlanPage, '/plan?tab=expenses', { ...FILLED, '/income-sources': [sourceDto] });
    expect(norm('expenses-rate-note')).toBeUndefined();
    expect(norm('plan-remainder')).toMatch(/EUR.*17 сентября.*устарел/);
  });

  const limits = (currency: string, index: number) => ({
    ...period,
    id: uuid(index + 1),
    name: currency,
    icon: null,
    monthlyLimit: '10',
    currency,
  });
  const bases = ['RUB', 'KZT', 'EUR', 'GBP'];
  const quoted = (dates: string[]) => ({
    ...FILLED,
    '/me/currencies': ['USD', ...bases].map(cur),
    '/income-sources': [sourceDto],
    '/budgets': bases.map(limits),
    '/rates': bases.map((base, i) => ({
      base,
      quote: 'USD',
      value: '1.2',
      date: dates[i] ?? dates[0],
      source: 'api',
    })),
  });

  it.each(['income', 'budgets', 'expenses'])(
    'groups one old day across %s and the remainder',
    async (tab) => {
      await open(PlanPage, '/plan?tab=' + tab, quoted(['2026-12-25']));
      const notes = w!.findAll('main a[href="/settings/rates"]');
      expect(notes).toHaveLength(1);
      const note = notes[0]!;
      expect(note.text()).toMatch(/Курсы EUR, GBP, KZT, RUB от 25 декабря устарели/);
      expect(note.attributes('data-stale')).toBe('true');
      expect(note.findAll('svg')).toHaveLength(2);
      expect(
        w!
          .get('main')
          .text()
          .match(/25 декабря/g),
      ).toHaveLength(1);
    },
  );

  it('dates the ledger and only the other stale days on the remainder', async () => {
    await open(PlanPage, '/plan', quoted(['2026-12-24', '2026-12-23', '2026-12-25', '2026-12-27']));
    expect(norm('income-rate-note')).toMatch(/EUR.*25 декабря/);
    expect(norm('plan-remainder')).toMatch(/KZT.*23 декабря.*RUB.*24 декабря/);
    expect(norm('plan-remainder')).not.toMatch(/25 декабря|27 декабря|GBP/);
  });

  it('names no currency and never repeats a shared fresh day', async () => {
    await open(PlanPage, '/plan', quoted(['2026-12-26']));
    expect(norm('income-rate-note')).toContain('По курсу на 26 декабря');
    expect(norm('income-rate-note')).not.toMatch(/EUR|GBP|KZT|RUB/);
    expect(norm('plan-remainder')).not.toContain('26 декабря');
  });

  it('dates a limit even if neither income nor expenses need conversion', async () => {
    await open(PlanPage, '/plan', { ...FILLED, '/budgets': [limits('USD', 0)] });
    expect(norm('income-rate-note')).toBeUndefined();
    expect(norm('plan-remainder')).toMatch(/EUR.*17 сентября.*устарел/);
  });

  it.each(['/expenses', '/budgets', '/income-sources'])(
    'ignores an ended item in %s',
    async (path) => {
      const ended = {
        ...(FILLED[path]![0] as object),
        currency: 'USD',
        activeTo: '2025-01-01',
        activeFrom: '2020-01-01',
      };
      await open(PlanPage, path === '/income-sources' ? '/plan?tab=expenses' : '/plan', {
        ...FILLED,
        [path]: [ended],
      });
      expect(norm('plan-remainder')).toBeDefined();
      expect(norm('plan-remainder')).not.toContain('17 сентября');
    },
  );

  it('is one figure over the income and the expenses, and none beside the Budgets', async () => {
    const said: (string | undefined)[] = [];
    for (const at of ['/plan', '/plan?tab=expenses']) {
      await open(PlanPage, at, FILLED);
      said.push(norm('plan-remainder-rule'));
      const caption = w!.get('[data-testid=plan-remainder-caption]');
      expect(caption.classes()).not.toContain('sr-only');
      expect(caption.text().replace(/\s/g, '')).toMatch(/Расходыибюджеты.*1350,00.*2700,00/);
      if (at.endsWith('expenses')) {
        expect(norm('expenses-planned')).toContain('950,00');
        expect(norm('expenses-blocks')).not.toContain('Food');
      }
      w!.unmount();
      document.body.innerHTML = '';
    }
    /* What is left in the Budgets is another number, and the two would be read together. */
    await open(PlanPage, '/plan?tab=budgets', FILLED);
    expect(norm('budgets-left')).toBeDefined();
    expect(norm('plan-remainder')).toBeUndefined();
    expect(new Set(said).size).toBe(1);
    expect(said[0]).toContain('остаётся после трат');
    expect(said[0]!.replace(/\s/g, '')).toContain('1350,00');
  });

  it('is no figure without an income, only what to do about it', async () => {
    await open(PlanPage, '/plan?tab=expenses', { ...FILLED, '/income-sources': [] });
    expect(norm('plan-remainder-rule')).toBe('Добавьте доход, чтобы видеть остаток');
  });

  const only = (over: object) => ({
    ...FILLED,
    '/income-sources': (FILLED['/income-sources'] as object[]).map((s) => ({ ...s, ...over })),
  });
  it('says when the income starts instead of asking to add one that is there', async () => {
    const data = only({ activeFrom: '2027-01-01' });
    await open(PlanPage, '/plan', data);
    expect(norm('plan-remainder-rule')).toBe(
      'Доход начнётся 1 января 2027, тогда появится и остаток',
    );
    expect(norm('income-later')).toContain('Начнётся 1 января 2027');
    w!.unmount();
    document.body.innerHTML = '';
    await open(PlanPage, '/plan', only({ currency: 'BTC' }));
    expect(norm('plan-remainder-rule')).toBe('У дохода нет курса, остаток не посчитать');
  });

  it('names only omissions that the open ledger has not already explained', async () => {
    const coin = (at: string) =>
      (FILLED[at] as { id: string }[]).map((e) => ({
        ...e,
        id: e.id.replace(/^./, '9'),
        name: `Coin ${at}`,
        currency: 'BTC',
      }));
    const data = Object.fromEntries(
      Object.entries(FILLED).map(([at, list]) => [
        at,
        ['/income-sources', '/expenses', '/budgets'].includes(at) ? [...list, ...coin(at)] : list,
      ]),
    );
    const said: Record<string, string | undefined> = {};
    for (const tab of ['income', 'expenses']) {
      await open(PlanPage, `/plan?tab=${tab}`, data);
      said[tab] = norm('plan-remainder');
      if (tab === 'expenses') expect(norm('expenses-segment')).toContain('Coin /budgets');
      w!.unmount();
      document.body.innerHTML = '';
    }
    w = undefined;
    const named = (tab: string) =>
      ['/income-sources', '/expenses', '/budgets'].filter((at) =>
        said[tab]!.includes(`Coin ${at}`),
      );
    expect(named('income')).toEqual(['/expenses', '/budgets']);
    expect(named('expenses')).toEqual(['/income-sources', '/budgets']);
  });

  it('says how long it has been since the last close once that is more than a month', async () => {
    const closed = (takenOn: string) => ({
      ...FILLED,
      '/snapshots': [{ ...novemberClosed, takenOn }],
    });
    await open(PlanPage, '/plan?tab=expenses', closed('2026-11-13'));
    expect(norm('plan-remainder-long')).toBe('План на месяц, а с закрытия уже 44 дня');
    w!.unmount();
    document.body.innerHTML = '';
    await open(PlanPage, '/plan?tab=expenses', closed('2026-11-22'));
    expect(norm('plan-remainder-rule')).toBeTruthy();
    expect(norm('plan-remainder-long')).toBeUndefined();
    w!.unmount();
    document.body.innerHTML = '';
    /* Nothing is left of no income, so there is nothing to say it of. */
    await open(PlanPage, '/plan?tab=expenses', { ...closed('2026-11-13'), '/income-sources': [] });
    expect(norm('plan-remainder-rule')).toBeTruthy();
    expect(norm('plan-remainder-long')).toBeUndefined();
  });
});
